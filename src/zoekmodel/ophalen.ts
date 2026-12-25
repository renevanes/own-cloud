/**
 * Een zoekmodel dat de eigenaar aanzet (foto's op inhoud, notities op betekenis): welke bestanden het zijn, en het ophalen ervan.
 * Net als bij de assistent staat het in de gegevensmap van deze server, gaat het niet mee in back-ups, en telt alleen een bestand
 * met het goede controlegetal.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { geheugen } from "../assistent/modellen.js";
import { config } from "../config.js";
import { getSetting, setSetting } from "../db.js";

interface Bron { pad: string; grootte: number; sha256: string }
export interface Zoekmodel<N extends string> { id: string; naam: string; repo: string; commit: string; bestanden: Record<N, Bron> }
/** Zoveel ruimte blijft er altijd over voor mail, foto's en back-ups. */
const VRIJ_HOUDEN = 3 * 1024 ** 3;
const motor = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../motor");

/** `json` staat in motor/, `totaal` is hoeveel MB geheugen de server moet hebben, `krap` de melding als dat er niet is. */
export function maakOphaler<N extends string>(o: { json: string; setting: string; map: string; totaal: number; krap: string; log: string }) {
  const MODEL = JSON.parse(fs.readFileSync(path.join(motor, o.json), "utf8")) as Zoekmodel<N>, NAMEN = Object.keys(MODEL.bestanden) as N[];
  const map = () => path.join(config.dataDir, o.map), pad = (n: N) => path.join(map(), `${n}-${MODEL.bestanden[n].sha256.slice(0, 12)}`);
  const grootte = NAMEN.reduce((n, k) => n + MODEL.bestanden[k].grootte, 0);
  const aan = () => getSetting(o.setting) === "aan", past = (totaal = geheugen().totaal) => totaal >= o.totaal;
  const heel = (n: N) => { try { return fs.statSync(pad(n)).size === MODEL.bestanden[n].grootte; } catch { return false; } };
  const klaar = () => NAMEN.every(heel);

  let bezig: { stop: AbortController; bytes: number } | null = null, fout: { tekst: string; op: number } | null = null;
  function stand() {
    if (!aan()) return { stand: "uit" as const };
    if (klaar()) return { stand: "klaar" as const };
    if (!bezig && fout) return { stand: "fout" as const, fout: fout.tekst };
    return { stand: "ophalen" as const, deel: (bezig?.bytes ?? 0) / grootte };
  }
  function zet(waarde: boolean) {
    if (waarde && !past()) throw Object.assign(new Error(o.krap), { statusCode: 409 });
    fout = null; setSetting(o.setting, waarde ? "aan" : "uit");
    if (!waarde) { bezig?.stop.abort(); fs.rmSync(map(), { recursive: true, force: true }); }
  }
  async function haal(n: N, taak: NonNullable<typeof bezig>) {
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
  async function haalModel(nu = Date.now()) {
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
        console.error(`${o.log}, model ophalen:`, (e as Error).message);
      }
    } finally { bezig = null; }
  }
  return { MODEL, grootte, aan, past, klaar, stand, zet, haalModel, stopOphalen: () => bezig?.stop.abort(),
    bestanden: () => Object.fromEntries(NAMEN.map((n) => [n, pad(n)])) as Record<N, string> };
}
