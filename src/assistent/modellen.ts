/**
 * De taalmodellen op de server: welke er zijn (motor/modellen.json, dezelfde lijst als in de app), welk model de eigenaar
 * koos, en het ophalen daarvan. Een model staat in de gegevensmap van deze server en gaat niet mee in back-ups: het is
 * openbaar en altijd opnieuw op te halen. Elk bestand wordt gecontroleerd op zijn SHA-256 voordat het gebruikt wordt.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { config } from "../config.js";
import { getSetting, setSetting } from "../db.js";
import { runtime } from "../cluster/runtime.js";

export interface Model {
  id: string; naam: string; versie: string; uitleg: string; repo: string; commit: string; bestand: string; grootte: number; sha256: string;
  /** MB vrij geheugen om te starten; MB geheugen dat een toestel in totaal hoort te hebben; aantal kernen waarmee het vlot genoeg is. */
  geheugen: number; totaal: number; kernen: number;
}

const here = path.dirname(fileURLToPath(import.meta.url));
export const motorDir = path.resolve(here, "../../motor");
export const MODELLEN: Model[] = JSON.parse(fs.readFileSync(path.join(motorDir, "modellen.json"), "utf8"));
const SETTING = "assistent_model", MB = 1024 ** 2, GB = 1024 ** 3;
/** Zoveel ruimte blijft er altijd over voor mail, foto's en back-ups. */
const VRIJ_HOUDEN = 3 * GB;

const map = () => path.join(config.dataDir, "ai-modellen");
export const modelPad = (m: Model) => path.join(map(), `${m.id}-${m.sha256.slice(0, 12)}.gguf`);
export const gekozen = (): Model | null => MODELLEN.find((m) => m.id === getSetting(SETTING)) ?? null;
// Alleen een gecontroleerd bestand krijgt deze naam, dus de grootte nakijken is genoeg.
export const klaar = (m: Model) => { try { return fs.statSync(modelPad(m)).size === m.grootte; } catch { return false; } };

/** Vrij en totaal geheugen in MB. MemAvailable telt mee wat Linux zo nodig vrijmaakt; os.freemem() doet dat niet overal. */
export function geheugen() {
  try {
    const t = fs.readFileSync("/proc/meminfo", "utf8"), mb = (k: string) => Math.round(Number(new RegExp(`^${k}:\\s+(\\d+)`, "m").exec(t)![1]) / 1024);
    return { vrij: mb("MemAvailable"), totaal: mb("MemTotal") };
  } catch { return { vrij: Math.round(os.freemem() / MB), totaal: Math.round(os.totalmem() / MB) }; }
}
const kernen = () => os.availableParallelism();
export const past = (m: Model, totaal = geheugen().totaal) => totaal >= m.totaal;
/** Het grootste model dat bij deze server past en er niet te traag op is. */
export const aanrader = (totaal = geheugen().totaal, k = kernen()): Model | null => MODELLEN.filter((m) => past(m, totaal) && k >= m.kernen).at(-1) ?? null;

// ───────── Ophalen ─────────
let bezig: { id: string; stop: AbortController; bytes: number; controle: boolean } | null = null;
let fout: { id: string; tekst: string; op: number } | null = null;
const OPNIEUW = 10 * 60_000;

export function stand() {
  const m = gekozen();
  if (!m) return { stand: "uit" as const };
  if (klaar(m)) return { stand: "klaar" as const };
  if (bezig?.id === m.id) return { stand: "ophalen" as const, deel: bezig.bytes / m.grootte, controle: bezig.controle };
  if (fout?.id === m.id) return { stand: "fout" as const, fout: fout.tekst };
  return { stand: "ophalen" as const, deel: 0, controle: false };
}

/** Alles weg wat niet bij het gekozen model hoort. */
function opruimen(houd: Model | null) {
  let namen: string[] = [];
  try { namen = fs.readdirSync(map()); } catch { return; }
  for (const n of namen) if (!houd || (n !== path.basename(modelPad(houd)) && n !== `${path.basename(modelPad(houd))}.deel`)) fs.rmSync(path.join(map(), n), { force: true });
}

export function kiesModel(id: string | null) {
  const m = id ? MODELLEN.find((x) => x.id === id) : null;
  if (id && !m) throw Object.assign(new Error("Dit model bestaat niet"), { statusCode: 400 });
  if (m && !past(m)) throw Object.assign(new Error("Dit model is te groot voor deze server"), { statusCode: 409 });
  if (bezig && bezig.id !== m?.id) bezig.stop.abort();
  fout = null;
  setSetting(SETTING, m?.id ?? "");
}

export const bron = (m: Model) => `${process.env.EIGEN_AI_BRON ?? "https://huggingface.co"}/${m.repo}/resolve/${m.commit}/${m.bestand}`;

async function haalOp(m: Model, taak: NonNullable<typeof bezig>) {
  fs.mkdirSync(map(), { recursive: true });
  const deel = `${modelPad(m)}.deel`;
  let al = 0; try { al = fs.statSync(deel).size; } catch { /* nog niets */ }
  if (al > m.grootte) { fs.rmSync(deel); al = 0; }
  const schijf = fs.statfsSync(map());
  if (schijf.bavail * schijf.bsize < m.grootte - al + VRIJ_HOUDEN) throw new Error("Er is te weinig ruimte op de server voor dit model");
  if (al < m.grootte) {
    // Geen eigen gegevens in dit verzoek: alleen welk openbaar bestand we willen.
    const r = await fetch(bron(m), { headers: al ? { Range: `bytes=${al}-` } : {}, signal: taak.stop.signal });
    if (!r.ok || !r.body) throw new Error(`Het model kon niet worden opgehaald (${r.status})`);
    if (r.status !== 206) al = 0;
    taak.bytes = al;
    const uit = fs.createWriteStream(deel, { flags: al ? "a" : "w" });
    try {
      for await (const stuk of Readable.fromWeb(r.body as never) as AsyncIterable<Buffer>) {
        taak.bytes += stuk.length;
        if (taak.bytes > m.grootte) throw new Error("Het opgehaalde model is niet het goede bestand");
        if (!uit.write(stuk)) await new Promise<void>((ok, mis) => { uit.once("drain", ok); uit.once("error", mis); });
      }
    } finally { await new Promise<void>((ok) => { uit.end(() => ok()); uit.once("error", () => ok()); }); }
  }
  taak.controle = true;
  const hash = crypto.createHash("sha256");
  for await (const stuk of fs.createReadStream(deel, { highWaterMark: 4 * MB, signal: taak.stop.signal })) hash.update(stuk as Buffer);
  if (hash.digest("hex") !== m.sha256) {
    const heel = fs.statSync(deel).size === m.grootte;
    if (heel) fs.rmSync(deel, { force: true });
    throw new Error(heel ? "Het opgehaalde model is niet het goede bestand" : "Het ophalen stopte halverwege");
  }
  fs.renameSync(deel, modelPad(m));
}

/** Elke paar seconden: is het gekozen model er nog niet, haal het dan op. Na een andere leider haalt die het zelf. */
export async function drainModel(nu = Date.now()) {
  if (bezig) return;
  const m = runtime.isLeader() ? gekozen() : null;
  opruimen(m);
  if (!m || klaar(m) || (fout?.id === m.id && nu - fout.op < OPNIEUW)) return;
  const taak = (bezig = { id: m.id, stop: new AbortController(), bytes: 0, controle: false });
  try { await haalOp(m, taak); fout = null; }
  catch (e) { if (!taak.stop.signal.aborted) {
    // fetch meldt een weggevallen verbinding als TypeError, met een Engelse tekst
    const tekst = e instanceof TypeError ? "De verbinding viel weg. Over tien minuten gaat het ophalen verder waar het was." : (e as Error).message;
    fout = { id: m.id, tekst, op: Date.now() }; console.error("assistent, model ophalen:", (e as Error).message); } }
  finally { bezig = null; }
}
export const stopOphalen = () => bezig?.stop.abort();
