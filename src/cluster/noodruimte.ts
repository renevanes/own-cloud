/**
 * De noodregel: is de schijf van deze server bijna vol, of past er geen volledige back-up meer op, dan gaan er grote bestanden af die een dag niet open waren.
 * Dat geldt voor elke server, ook als verplaatsen uit staat, nog in de bedenktijd zit of deze server niet meedoet: een volle schijf legt alles stil.
 * De controle is precies die van gewoon verplaatsen (goedekopie.ts): twee verschillende plekken, en de inhoud klopt. Kan er niets weg, dan blijft alles staan.
 */
import path from "node:path";
import { kijkHier, wisHier } from "../ingepakt.js";
import { schijfmeter } from "../schijfruimte.js";
import { encryptedSize } from "./crypto.js";
import { zonderBetaald } from "./betaaldlezen.js";
import { nakijker, staatErNog } from "./goedekopie.js";
import { SERVER_MIN, doetMee, laagVan, plekVan, plekkenVan, type Tempo } from "./lagen.js";
import { leesNood, nogWeg, zetNood } from "./noodstand.js";
import type { ClusterService } from "./service.js";
import { kennis, lijsten } from "./verdelen.js";

const UUR = 3600e3, DAG = 24 * UUR, NOOD: Tempo = { dagen: 1, backup: "gewoon" };
/** Lezen kan geld kosten. Levert het niets op, dan stopt het voor die dag na zoveel bytes; de volgende dag zijn eerst andere bestanden aan de beurt. */
export const MIS_MAX = 20e9;
/** Klopte een kopie niet, dan pas na een paar uur weer: anders haalt een volle server elke tien minuten hetzelfde op. */
const mis = new WeakMap<ClusterService, Map<string, number>>(), bezig = new WeakMap<ClusterService, Promise<unknown>>();

/** Haalt bestanden weg tot er `doel` bytes vrij zijn. Eén tegelijk. Geeft terug of dat lukte. */
export function noodRuimte(svc: ClusterService, doel: number, nu = Date.now()): Promise<boolean> {
  const p = (bezig.get(svc) ?? Promise.resolve()).catch(() => {}).then(() => doe(svc, doel, nu));
  bezig.set(svc, p); return p;
}
async function doe(svc: ClusterService, doel: number, nu: number): Promise<boolean> {
  const genoeg = () => (schijfmeter.ruimte(svc.dataDir)?.vrij ?? Infinity) >= doel;
  if (genoeg()) return true;
  if (!svc.db) return false;
  const l = await lijsten(svc), weet = kennis(svc), wacht = svc.db.prepare("SELECT 1 FROM blob_queue WHERE rel = ?"), kan: { rel: string; abs: string; size: number; op: number; st: NonNullable<ReturnType<typeof kijkHier>>["st"] }[] = [];
  let n = 0, eerder = false, betaald = false, later = false, fout = mis.get(svc); if (!fout) mis.set(svc, (fout = new Map()));
  for (const rel of new Set(l.size >= 2 ? await svc.referencedBlobs() : [])) {
    if (++n % 200 === 0) await new Promise((r) => setImmediate(r));
    if (!doetMee(rel)) continue;
    if ((fout.get(rel) ?? 0) > nu) { eerder = true; continue; }
    const abs = path.join(svc.dataDir, rel), h = kijkHier(abs); if (!h || h.size < SERVER_MIN || h.st.nlink > 1) continue;
    const op = Math.max(h.st.atimeMs, h.st.mtimeMs, weet.gebruik.get(rel)?.laatst ?? 0);
    if (nu - op >= DAG) kan.push({ rel, abs, size: h.size, op, st: h.st });
  }
  const configs = new Map(svc.stores.map((s) => [s.name, s.config])), gratis = zonderBetaald(l, configs), bewezen = nakijker(svc, l, { alleenBewezen: true }), kijk = nakijker(svc, gratis);
  const was = leesNood(svc.dataDir).mis, voorNiets = was && nu - was.at < DAG ? was : { at: nu, bytes: 0 };
  const weg: string[] = []; let bytes = 0, bewaard = 0;
  /** Zonder pauze ertussen gevraagd en gewist: niemand kan er nog tussen komen. */
  const magNog = (b: (typeof kan)[number]) => {
    const h = kijkHier(b.abs); if (!svc.db || !h || wacht.get(b.rel)) return false;
    return h.st.atimeMs === b.st.atimeMs && h.st.mtimeMs === b.st.mtimeMs && h.st.size === b.st.size && (kennisVan(svc, b.rel) ?? 0) <= b.op;
  };
  try {
    for (const b of kan.sort((a, z) => Number(fout!.has(a.rel)) - Number(fout!.has(z.rel)) || a.op - z.op)) {
      if (genoeg()) break;
      if (wacht.get(b.rel)) continue;
      const x = { rel: b.rel, grootte: encryptedSize(b.size), klein: weet.klein.get(b.rel), mtime: b.st.mtimeMs };
      let goed = await bewezen.waarGoed(x, NOOD, true);
      if (!goed) {
        const lees = plekkenVan(gratis, configs, x.rel, x.grootte, x.klein), plekken = (p: typeof lees) => new Set(p.map((y) => y.plek)).size;
        if (plekken(lees) < 2) { if (plekken(plekkenVan(l, configs, x.rel, x.grootte, x.klein)) >= 2) betaald = true; continue; }
        if (voorNiets.bytes >= MIS_MAX) { later = true; continue; }
        goed = await kijk.waarGoed(x, NOOD, true);
        if (!goed) {
          fout.set(b.rel, nu + (l.size === svc.stores.length ? 6 : 1) * UUR); voorNiets.bytes += x.grootte * lees.filter((y) => y.direct).length;
          zetNood(svc.dataDir, { ...leesNood(svc.dataDir), mis: voorNiets }); continue;
        }
      }
      if (!(await staatErNog(goed, b.rel)) || !magNog(b)) continue;
      wisHier(b.abs); weg.push(b.rel); bytes += b.st.size;
      if (weg.length - bewaard >= 50) { svc.elders.bewaar(weg.slice(bewaard)); bewaard = weg.length; }
    }
  } finally {
    if (weg.length > bewaard) svc.elders.bewaar(weg.slice(bewaard));
    // Zolang het krap blijft kijkt de server steeds opnieuw; de eigenaar ziet wat er in die hele tijd af ging.
    const stand = leesNood(svc.dataDir), vorig = stand.werk && !stand.werk.genoeg && nu - stand.werk.at < DAG ? stand.werk : { aantal: 0, bytes: 0 }, klaar = genoeg();
    const waarom = new Set(svc.stores.map((s) => plekVan(s.config))).size < 2 ? "plek" : l.size < svc.stores.length ? "stil" : betaald ? "betaald" : later ? "later" : kan.length || eerder ? "kopie" : "vers";
    zetNood(svc.dataDir, { ...stand, werk: { at: nu, aantal: vorig.aantal + weg.length, bytes: vorig.bytes + bytes, genoeg: klaar, doel, ...(klaar ? {} : { waarom }) } });
  }
  if (weg.length) console.log(`🧹 ${weg.length} grote bestanden staan nu alleen nog in de opslag: de schijf was bijna vol`);
  return genoeg();
}
const kennisVan = (svc: ClusterService, rel: string) => { try { return svc.db!.prepare("SELECT laatst FROM bestand_gebruik WHERE rel = ?").pluck().get(rel) as number | undefined; } catch { return undefined; } };

/** Na het terughalen: zeggen wat er gebeurde, en vergeten wat niet meer van één plek afhangt (weer hier, weggegooid, of ook op een tweede plek). */
export async function noodNakijken(svc: ClusterService) {
  const b = leesNood(svc.dataDir); if (!b.een.length || !svc.db) return;
  if (!b.gezegd) console.warn(`${b.een.length} grote bestanden gingen van deze server, want anders pasten de gegevens er niet op. Ze staan nu alleen in de opslag, op één plek.`);
  const refs = new Set(await svc.referencedBlobs()), l = svc.stores.length > 1 ? await lijsten(svc) : null;
  // De klasse telt mee: het archief van Scaleway staat altijd in Parijs.
  const plekken = (rel: string) => new Set(svc.stores.flatMap((s) => { const o = l?.get(s.name)?.get(rel); return o ? [plekVan(s.config, laagVan(o.klasse))] : []; })).size;
  const een = nogWeg(svc.dataDir, b.een).filter((rel) => refs.has(rel) && plekken(rel) < 2);
  zetNood(svc.dataDir, { ...leesNood(svc.dataDir), een, gezegd: true });
}
