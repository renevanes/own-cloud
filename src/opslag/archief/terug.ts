/**
 * Uit het archief halen. Even (het bestand komt een week op de server en blijft verder in het archief) of voorgoed (het hoort er niet meer bij). Staat
 * er nergens een kopie die meteen leest, dan vraagt de cloud de aanbieder om het klaar te zetten. Dat duurt een paar minuten tot een dag, dus elke
 * keer kijken we wat later opnieuw. De lijst staat in de database: na een herstart of op een andere server gaat het gewoon verder.
 */
import { access } from "../../bestanden/delen.js";
import { miniVan } from "../../bestanden/plaatjes.js";
import { fail, getFile, type FileRow } from "../../bestanden/basis.js";
import { absData } from "../../blobs.js";
import { clusterService } from "../../cluster/routes.js";
import { runtime } from "../../cluster/runtime.js";
import { NOG_EVEN } from "../../cluster/lagen.js";
import type { ClusterService } from "../../cluster/service.js";
import { vergeetVaste } from "../../cluster/verdelen.js";
import { db } from "../../db.js";
import { staatHier } from "../../ingepakt.js";
import { houdVrij, schijfmeter } from "../../schijfruimte.js";
import { meld } from "../../meldingen/index.js";
import { registreerSoort } from "../../meldingen/soorten.js";
import { vertaalBericht } from "../../taal/berichten.js";
import { taalVoor } from "../../taal/gebruiker.js";
import { nuGebruikt } from "../gebruik.js";
import { gekozen, gearchiveerd, keuzeVoor, zonderBeeld } from "../vast.js";
import { alles, eisArchief, gekozenDingen, naKeuze, zetKeuze } from "./index.js";
import { bewaarBeeld } from "./beeld.js";
import { ARCHIEF_FEATURE } from "./kan.js";

registreerSoort({ id: "cloud.archief", onderdeel: "cloud", naam: "Uit het archief gehaald", uitleg: "Als iets wat je terughaalde uit het diepe archief klaarstaat.", standaard: { telefoon: false, computer: false, belang: "stil" }, direct: true });

const DAG = 864e5, SNEL = process.env.CLUSTER_FAST === "1";
/** Zoveel bestanden kun je er in één keer uit halen. */
const MAX = 5000;
/** Een dag is het langste wat een aanbieder belooft (Scaleway, 29-12-2026). */
export const HOOGUIT = DAG;

/** Zet deze bestanden op de lijst om terug te halen. Geeft terug hoeveel er al waren en hoeveel er nog komen. */
function vraagTerug(user: number, svc: ClusterService, bladen: { id: number; pad: string | null; bytes: number }[], nu: number) {
  const mist = bladen.filter((b) => b.pad && !staatHier(absData(b.pad)));
  if (mist.length > MAX) throw fail(413, "Dit is te veel tegelijk. Kies een map die erin zit.");
  const r = schijfmeter.ruimte(svc.dataDir), nodig = mist.reduce((a, b) => a + b.bytes, 0);
  if (r && r.vrij - nodig < houdVrij(r.totaal)) throw fail(413, "Er is niet genoeg ruimte op je server om dit terug te halen. Kies minder tegelijk.");
  const zet = db.prepare("INSERT INTO opslag_terug (file_id, user_id, gevraagd, klaar) VALUES (?,?,?,NULL) ON CONFLICT(file_id, user_id) DO UPDATE SET gevraagd = excluded.gevraagd, klaar = NULL");
  db.transaction(() => { for (const b of mist) zet.run(b.id, user, nu); })();
  if (mist.length) void terugRonde().catch((e) => console.error("uit het archief:", (e as Error).message));
  return { klaar: bladen.length - mist.length, komt: mist.length };
}

/** Even terughalen om te openen. Mag ook wie het alleen mag bekijken. */
export async function haalTerug(user: number, ids: number[]) {
  const svc = clusterService(); eisArchief(); if (!svc) throw fail(409, "Dit kan nu niet");
  const dingen = [...new Set(ids)].map((id) => { const a = access(id, user); if (!a || a.file.deleted_at) throw fail(404, "Dit bestand of deze map bestaat niet meer"); return a.file; });
  const bladen = [];
  for (const f of dingen) bladen.push(...(f.is_folder ? (await alles(f.user_id, [f])).filter((b) => !b.map) : [{ id: f.id, pad: f.path, bytes: f.size }]));
  return vraagTerug(user, svc, bladen, Date.now());
}

/** Voorgoed uit het archief: het volgt weer de gewone regels, ook als de map erboven gearchiveerd blijft. */
export async function uitArchief(user: number, ids: number[]) {
  const svc = clusterService(), dingen = gekozenDingen(user, ids), bladen = await alles(user, dingen), van = keuzeVoor(db), nu = Date.now();
  const was = bladen.filter((b) => !b.map && gearchiveerd(van(b.id)?.wijze));
  if (!was.length) throw fail(409, "Dit staat niet in het archief");
  db.transaction(() => {
    const in_ = new Set(db.prepare("SELECT file_id FROM opslag_vast WHERE user_id = ? AND wijze IN ('archief', 'diep', 'gewoon')").pluck().all(user) as number[]);
    for (const b of bladen) if (in_.has(b.id)) zetKeuze({ id: b.id, user_id: user }, null);
    const na = keuzeVoor(db); for (const f of dingen) if (gearchiveerd(na(f.id)?.wijze)) zetKeuze(f, "gewoon");
    // Het telt als net gebruikt: anders ging een oud bestand door je profiel meteen weer weg.
    for (const b of was) if (b.pad) nuGebruikt(b.pad, nu);
  })();
  naKeuze(user, dingen.map((f) => ({ naar: "gewoon", naam: f.name })));
  if (!svc) return { klaar: was.length, komt: 0 };
  try { return vraagTerug(user, svc, was, nu); } catch { return { klaar: 0, komt: 0, later: true }; } // het opent nog steeds, alleen niet vanaf de server
}

interface Rij { file_id: number; user_id: number; gevraagd: number; path: string | null; name: string; parent_id: number | null; is_folder: number }
/** Wanneer we een bestand weer proberen: eerst snel, daarna steeds iets later, hooguit elk kwartier. */
const nog = new Map<string, { na: number; keer: number }>();
let bezig: Promise<void> | null = null, straks: NodeJS.Timeout | null = null;
/** Elke minuut (rondes.ts), en eerder als er dan al iets aan de beurt is. */
export function terugRonde(): Promise<void> {
  return (bezig ??= ronde().finally(() => {
    bezig = null; if (straks) clearTimeout(straks); if (!nog.size) return;
    straks = setTimeout(() => void terugRonde().catch((e) => console.error("uit het archief:", (e as Error).message)), Math.max(1000, Math.min(...[...nog.values()].map((n) => n.na)) - Date.now())); straks.unref();
  }));
}
async function ronde() {
  const svc = clusterService();
  if (!svc?.db || !runtime.isLeader() || runtime.featuresBlocked() || runtime.featureMissing(ARCHIEF_FEATURE)) return;
  db.prepare("DELETE FROM opslag_terug WHERE klaar < ?").run(Date.now() - NOG_EVEN * DAG);
  const open = db.prepare("SELECT t.file_id, t.user_id, t.gevraagd, f.path, f.name, f.parent_id, f.is_folder FROM opslag_terug t LEFT JOIN files f ON f.id = t.file_id WHERE t.klaar IS NULL ORDER BY t.gevraagd, t.file_id").all() as Rij[];
  if (!open.length) { nog.clear(); return; }
  const per = new Map<string, Rij[]>();
  for (const r of open) { if (!r.path) db.prepare("DELETE FROM opslag_terug WHERE file_id = ? AND user_id = ?").run(r.file_id, r.user_id); else per.set(r.path, [...(per.get(r.path) ?? []), r]); }
  const werk = [...per.keys()].filter((rel) => (nog.get(rel)?.na ?? 0) <= Date.now());
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let rel; (rel = werk.shift()); ) {
      if (!runtime.isLeader()) return;
      if (await svc.fetchBlob(rel).catch(() => false)) { nog.delete(rel); klaar(per.get(rel)!); continue; }
      const keer = (nog.get(rel)?.keer ?? 0) + 1; nog.set(rel, { keer, na: Date.now() + (SNEL ? 1000 : Math.min(15, 2 ** (keer - 1)) * 60_000) });
    }
  }));
}
function klaar(rijen: Rij[]) {
  const nu = Date.now();
  for (const r of rijen) {
    nuGebruikt(r.path!, nu); db.prepare("UPDATE opslag_terug SET klaar = ? WHERE file_id = ? AND user_id = ?").run(nu, r.file_id, r.user_id);
    // Eén bericht als alles van deze keer er is.
    if (db.prepare("SELECT 1 FROM opslag_terug WHERE user_id = ? AND gevraagd = ? AND klaar IS NULL").get(r.user_id, r.gevraagd)) continue;
    const n = db.prepare("SELECT COUNT(*) FROM opslag_terug WHERE user_id = ? AND gevraagd = ?").pluck().get(r.user_id, r.gevraagd) as number; if (nu - r.gevraagd < 60_000) continue; // je zat er nog bij
    const t = taalVoor(r.user_id);
    meld(r.user_id, "cloud.archief", { sleutel: `archief:${r.gevraagd}`, vertaald: true, titel: vertaalBericht(t, "Terug uit het archief", { los: true }), tekst: n === 1 ? r.name : vertaalBericht(t, `${n} bestanden staan weer klaar.`), link: n === 1 && r.parent_id ? `bestanden/${r.parent_id}` : "instellingen/archief" });
  }
}

/** Bewaart de kleine voorbeelden van foto's die naar het diepe archief gaan, een paar per keer. Daarna mogen ze pas echt weg. */
export async function beeldRonde(max = 20) {
  const svc = clusterService(); if (!svc?.db || !runtime.isLeader() || runtime.featuresBlocked() || runtime.featureMissing(ARCHIEF_FEATURE)) return;
  if (!db.prepare("SELECT 1 FROM opslag_vast WHERE wijze = 'diep' LIMIT 1").get()) return;
  const diep = [...gekozen(db)].filter(([, k]) => gearchiveerd(k.wijze)).map(([rel]) => rel), rels = zonderBeeld(db, diep, max); if (!rels.length) return;
  for (const rel of rels) {
    const f = db.prepare("SELECT * FROM files WHERE path = ? LIMIT 1").get(rel) as FileRow | undefined; if (!f?.sha256) continue;
    bewaarBeeld(f.sha256, await miniVan(f));
  }
  if (rels.length < max) { vergeetVaste(svc); svc.verdeelNu(); }
}

/** Wat er nu terugkomt of net klaarstaat, per keer dat iemand erom vroeg. */
export function lopend(user: number) {
  const rijen = db.prepare("SELECT t.gevraagd, COUNT(*) AS aantal, COUNT(t.klaar) AS klaar, MIN(t.file_id) AS eerste FROM opslag_terug t WHERE t.user_id = ? GROUP BY t.gevraagd ORDER BY t.gevraagd DESC LIMIT 20").all(user) as { gevraagd: number; aantal: number; klaar: number; eerste: number }[];
  return rijen.map(({ eerste, ...r }) => { const f = getFile(eerste); return { ...r, naam: f?.name ?? "", id: r.aantal === 1 ? eerste : null, map: f?.parent_id ?? null, uiterlijk: r.gevraagd + HOOGUIT }; });
}
