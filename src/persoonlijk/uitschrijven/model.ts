/**
 * Het spraakmodel: welke er zijn (spraak/modellen.json), welk de eigenaar koos, en het ophalen daarvan. Net als bij de assistent
 * staat het in de gegevensmap van deze server, gaat het niet mee in back-ups, en telt alleen een bestand met het goede controlegetal.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { geheugen } from "../../assistent/modellen.js";
import { config } from "../../config.js";
import { getSetting, setSetting } from "../../db.js";
import { mis } from "../bak.js";

export interface Spraakmodel { id: string; versie: string; repo: string; commit: string; bestand: string; grootte: number; sha256: string; geheugen: number; totaal: number }
export const spraakDir = fileURLToPath(new URL("../../../spraak", import.meta.url));
export const MODELLEN = JSON.parse(fs.readFileSync(path.join(spraakDir, "modellen.json"), "utf8")) as Spraakmodel[];
const SETTING = "uitschrijven_model", VRIJ_HOUDEN = 3 * 1024 ** 3, OPNIEUW = 10 * 60_000;

const map = () => path.join(config.dataDir, "spraak-model");
export const modelPad = (m: Spraakmodel) => path.join(map(), `${m.id}-${m.sha256.slice(0, 12)}.bin`);
export const gekozen = () => MODELLEN.find((m) => m.id === getSetting(SETTING)) ?? null;
export const klaar = (m: Spraakmodel) => { try { return fs.statSync(modelPad(m)).size === m.grootte; } catch { return false; } };
export const past = (m: Spraakmodel, totaal = geheugen().totaal) => totaal >= m.totaal;
/** Het beste model tot en met Nauwkeurig: het grootste is op een gewone server te traag om uit onszelf aan te raden. */
export const aanrader = () => MODELLEN.filter((m) => m.id !== "groot" && past(m)).at(-1) ?? null;
export const ruimteVrij = (dir: string, nodig: number) => { const s = fs.statfsSync(dir); return s.bavail * s.bsize >= nodig + VRIJ_HOUDEN; };

let bezig: { id: string; stop: AbortController; bytes: number } | null = null, fout: { id: string; tekst: string; op: number } | null = null;
export function stand() {
  const m = gekozen();
  if (!m) return { stand: "uit" as const };
  if (klaar(m)) return { stand: "klaar" as const };
  if (bezig?.id !== m.id && fout?.id === m.id) return { stand: "fout" as const, fout: fout.tekst };
  return { stand: "ophalen" as const, deel: bezig?.id === m.id ? bezig.bytes / m.grootte : 0 };
}
export function kies(id: string | null) {
  const m = id === null ? null : MODELLEN.find((x) => x.id === id);
  if (m === undefined) throw mis("Dit model bestaat niet");
  if (m && !past(m)) throw mis("Dit model is te groot voor deze server", 409);
  if (bezig && bezig.id !== m?.id) bezig.stop.abort();
  fout = null; setSetting(SETTING, m?.id ?? "");
  if (!m) fs.rmSync(map(), { recursive: true, force: true });
}
export const stopOphalen = () => bezig?.stop.abort();

/** Haalt het gekozen model op als het er nog niet is. Elke server die leider wordt, haalt het zelf. */
export async function haalModel(nu = Date.now()) {
  const m = gekozen();
  if (bezig || !m || klaar(m) || (fout?.id === m.id && nu - fout.op < OPNIEUW)) return;
  const taak = (bezig = { id: m.id, stop: new AbortController(), bytes: 0 });
  try {
    fs.mkdirSync(map(), { recursive: true });
    for (const f of fs.readdirSync(map())) fs.rmSync(path.join(map(), f), { force: true });
    if (!ruimteVrij(map(), m.grootte)) throw new Error("Er is te weinig ruimte op de server voor het spraakmodel");
    const deel = `${modelPad(m)}.deel`, hash = crypto.createHash("sha256");
    // Geen eigen gegevens in dit verzoek: alleen welk openbaar bestand we willen.
    const r = await fetch(`${process.env.EIGEN_AI_BRON ?? "https://huggingface.co"}/${m.repo}/resolve/${m.commit}/${m.bestand}`, { signal: taak.stop.signal });
    if (!r.ok || !r.body) throw new Error(`Het spraakmodel kon niet worden opgehaald (${r.status})`);
    await pipeline(Readable.fromWeb(r.body as never), new Transform({ transform(stuk: Buffer, _c, verder) {
      taak.bytes += stuk.length; hash.update(stuk);
      verder(taak.bytes > m.grootte ? new Error("Het opgehaalde spraakmodel is niet het goede bestand") : null, stuk);
    } }), fs.createWriteStream(deel), { signal: taak.stop.signal });
    if (hash.digest("hex") !== m.sha256) { fs.rmSync(deel, { force: true }); throw new Error("Het opgehaalde spraakmodel is niet het goede bestand"); }
    fs.renameSync(deel, modelPad(m)); fout = null;
  } catch (e) {
    if (!taak.stop.signal.aborted) {
      fout = { id: m.id, tekst: e instanceof TypeError ? "De verbinding viel weg. Over tien minuten proberen we het opnieuw." : (e as Error).message, op: Date.now() };
      console.error("uitschrijven, model ophalen:", (e as Error).message);
    }
  } finally { bezig = null; }
}
