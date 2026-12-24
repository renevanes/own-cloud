/**
 * Het zoekmodel voor foto's: welke bestanden het zijn (model.json), en het ophalen ervan zodra de eigenaar het aanzet. Net als bij
 * de assistent staat het in de gegevensmap van deze server, gaat het niet mee in back-ups, en telt alleen een bestand met het
 * goede controlegetal.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { config } from "../../config.js";
import { getSetting, setSetting } from "../../db.js";
import { geheugen } from "../../assistent/modellen.js";
import type { Bestanden } from "./rekenen.js";

type Naam = keyof Bestanden;
interface Bron { pad: string; grootte: number; sha256: string }
const here = path.dirname(fileURLToPath(import.meta.url));
export const MODEL = JSON.parse(fs.readFileSync(path.resolve(here, "../../../motor/fotozoeken.json"), "utf8")) as { id: string; naam: string; repo: string; commit: string; bestanden: Record<Naam, Bron> };
const NAMEN = Object.keys(MODEL.bestanden) as Naam[], SETTING = "foto_inhoud", GB = 1024 ** 3;
/** Zoveel ruimte blijft er altijd over voor mail, foto's en back-ups. */
const VRIJ_HOUDEN = 3 * GB;
/** MB vrij geheugen om te mogen beginnen, en wat een server in totaal hoort te hebben (gemeten met Fotozoek-proef). */
export const NODIG = { beeld: 400, tekst: 700, totaal: 1700 };

const map = () => path.join(config.dataDir, "foto-model");
const pad = (n: Naam) => path.join(map(), `${n}-${MODEL.bestanden[n].sha256.slice(0, 12)}`);
export const bestanden = (): Bestanden => ({ beeld: pad("beeld"), tekst: pad("tekst"), woorden: pad("woorden") });
export const grootte = NAMEN.reduce((n, k) => n + MODEL.bestanden[k].grootte, 0);
export const aan = () => getSetting(SETTING) === "aan";
export const past = (totaal = geheugen().totaal) => totaal >= NODIG.totaal;
const heel = (n: Naam) => { try { return fs.statSync(pad(n)).size === MODEL.bestanden[n].grootte; } catch { return false; } };
export const klaar = () => NAMEN.every(heel);

let bezig: { stop: AbortController; bytes: number } | null = null, fout: { tekst: string; op: number } | null = null;
export function stand() {
  if (!aan()) return { stand: "uit" as const };
  if (klaar()) return { stand: "klaar" as const };
  if (!bezig && fout) return { stand: "fout" as const, fout: fout.tekst };
  return { stand: "ophalen" as const, deel: (bezig?.bytes ?? 0) / grootte };
}
export function zet(waarde: boolean) {
  if (waarde && !past()) throw Object.assign(new Error("Deze server heeft te weinig geheugen om foto's op inhoud te doorzoeken"), { statusCode: 409 });
  fout = null; setSetting(SETTING, waarde ? "aan" : "uit");
  if (!waarde) { bezig?.stop.abort(); fs.rmSync(map(), { recursive: true, force: true }); }
}
export const stopOphalen = () => bezig?.stop.abort();

async function haal(n: Naam, taak: NonNullable<typeof bezig>) {
  const b = MODEL.bestanden[n], deel = `${pad(n)}.deel`, hash = crypto.createHash("sha256");
  const r = await fetch(`${process.env.EIGEN_AI_BRON ?? "https://huggingface.co"}/${MODEL.repo}/resolve/${MODEL.commit}/${b.pad}`, { signal: taak.stop.signal });
  if (!r.ok || !r.body) throw new Error(`Het zoekmodel kon niet worden opgehaald (${r.status})`);
  let al = 0;
  await pipeline(Readable.fromWeb(r.body as never), new Transform({ transform(stuk: Buffer, _c, verder) {
    al += stuk.length; taak.bytes += stuk.length; hash.update(stuk);
    verder(al > b.grootte ? new Error("Het opgehaalde zoekmodel is niet het goede bestand") : null, stuk);
  } }), fs.createWriteStream(deel), { signal: taak.stop.signal });
  if (hash.digest("hex") !== b.sha256) { fs.rmSync(deel, { force: true }); throw new Error("Het opgehaalde zoekmodel is niet het goede bestand"); }
  fs.renameSync(deel, pad(n));
}

/** Haalt op wat er nog mist. Elke server die leider wordt, haalt het zelf. */
export async function haalModel(nu = Date.now()) {
  if (bezig || !aan() || klaar() || (fout && nu - fout.op < 10 * 60_000)) return;
  const taak = (bezig = { stop: new AbortController(), bytes: 0 });
  try {
    fs.mkdirSync(map(), { recursive: true });
    const goed = new Set(NAMEN.map((n) => path.basename(pad(n))));
    for (const f of fs.readdirSync(map())) if (!goed.has(f)) fs.rmSync(path.join(map(), f), { force: true });
    const nodig = NAMEN.filter((n) => !heel(n)), bytes = nodig.reduce((s, n) => s + MODEL.bestanden[n].grootte, 0), schijf = fs.statfsSync(map());
    taak.bytes = grootte - bytes;
    if (schijf.bavail * schijf.bsize < bytes + VRIJ_HOUDEN) throw new Error("Er is te weinig ruimte op de server voor het zoekmodel");
    for (const n of nodig) await haal(n, taak);
    fout = null;
  } catch (e) {
    if (!taak.stop.signal.aborted) {
      fout = { tekst: e instanceof TypeError ? "De verbinding viel weg. Over tien minuten proberen we het opnieuw." : (e as Error).message, op: Date.now() };
      console.error("foto's op inhoud, model ophalen:", (e as Error).message);
    }
  } finally { bezig = null; }
}
