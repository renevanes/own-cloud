/** Wat het scherm Back-ups laat zien: per opslagplaats wat er staat, wat er volgens het schema weg gaat, wat het kost en hoe het er over een jaar uitziet. */
import { bekend, inhoud } from "../cluster/backupkaart.js";
import { keuzes, schemaVoor, UREN, type Keuzes } from "../cluster/backupkeuzes.js";
import { DAG, KEUZES, PROFIELEN, UUR, doetMee, kanRuilen, kies, naVerloop, profielVan, volNa, type Reden, type Schema, type Stuk, type Wijzigingen } from "../cluster/bewaarschema.js";
import { klasse, type Laag } from "../cluster/lagen.js";
import { kan as kanLangslot, kanSlot, langslot, MAANDEN } from "../cluster/langslot.js";
import { HOOGUIT, lijst as losse, magWeg, type Los } from "../cluster/lossebackups.js";
import type { ClusterService } from "../cluster/service.js";
import { kenmerk, type ObjectStore } from "../cluster/stores.js";
import { metDagen, slotVan, som } from "../cluster/uitdunnen.js";
import { dichtePlekken, wijzigingenWeg } from "../cluster/uitdunronde.js";
import { weggegooid } from "../cluster/weggegooidronde.js";
import { taakStand } from "../druk.js";
import { getUser } from "../users.js";
import { plekNaam } from "../zekerheid/opslagplek.js";
import { ontdooid } from "./archief.js";

const LAGEN: Laag[] = ["gewoon", "zuinig", "archief"], GB = 1e9;
/** Euro per GB per maand; null als we hem niet zeker weten. Heeft deze opslag de soort niet, dan staat alles er in de gewone. */
function prijs(svc: ClusterService, s: ObjectStore, laag: Laag): number | null {
  if (s.config.eigen) return 0;
  return laag === "gewoon" || !klasse(s.config, laag) ? svc.gewonePrijs(s.name) : klasse(s.config, laag)!.prijs;
}
const kost = (delen: [bytes: number, prijs: number | null][]) => (delen.some(([b, p]) => b && p === null) ? null : delen.reduce((n, [b, p]) => n + (b / GB) * (p ?? 0), 0));

const slot = new WeakMap<ObjectStore, { at: number; dagen: Promise<number> }>();
/** Staat alles hier na het toevoegen langer op slot dan het schema zegt, dan blijft het zo lang. Een dag onthouden: het verandert nooit vanzelf. */
async function echt(s: ObjectStore, x: Schema): Promise<Schema> {
  let w = slot.get(s); if (!w || Date.now() - w.at > DAG) slot.set(s, w = { at: Date.now(), dagen: slotVan(s) });
  return metDagen(x, await w.dagen);
}

/** Hoe groot een back-up nu is, en hoeveel er per dag aan wijzigingen bij komt. */
function maat(stukken: Stuk[], w: Wijzigingen | null) {
  const nieuw = stukken.filter((x) => x.waar === "nieuw"), dagen = nieuw.length ? Math.max(1, (nieuw[0].ts - nieuw.at(-1)!.ts) / DAG) : 1;
  return { grootte: nieuw[0]?.size ?? 0, perDag: (w?.bytes ?? 0) / dagen };
}
function straks(svc: ClusterService, s: ObjectStore, x: Schema, uren: number, m: ReturnType<typeof maat>, dagen: number) {
  const n = naVerloop(x, dagen, uren), lang = kanRuilen(s.config, x) ? x.lang : x.kort, los = m.perDag * Math.min(dagen, x.alles || dagen);
  return { recent: n.recent, ouder: n.ouder, bytes: (n.recent + n.ouder) * m.grootte + los, kost: kost([[n.recent * m.grootte, prijs(svc, s, x.kort)], [n.ouder * m.grootte, prijs(svc, s, lang)], [los, prijs(svc, s, "gewoon")]]) };
}

/** Per opslagplaats; `anders`: alsof dit schema gold, voor het voorbeeld in het venster. */
async function plek(svc: ClusterService, s: ObjectStore, k: Keuzes, anders?: Schema) {
  const id = kenmerk(s.config), mee = doetMee(s), gekozen = anders ?? schemaVoor(k, s.config), uren = svc.policy().snapshotEveryHours, { naam, land } = plekNaam(svc)(s.name);
  const basis = {
    id, naam, land, opslag: s.name, doel: mee ? "backup" as const : s.config.eigen ? "eigen" as const : "werk" as const, dicht: dichtePlekken(svc).includes(id), anders: !!k.eigen[id],
    soorten: Object.fromEntries(LAGEN.map((l) => [l, l === "gewoon" || klasse(s.config, l) ? { prijs: prijs(svc, s, l) } : null])) as Record<Laag, { prijs: number | null } | null>,
  };
  let i: Awaited<ReturnType<typeof inhoud>>, x: Schema;
  try { i = await inhoud(svc, s); x = mee ? await echt(s, gekozen).catch(() => gekozen) : gekozen; } catch { return { ...basis, stil: true as const, schema: mee ? gekozen : null, profiel: mee ? profielVan(gekozen) : null }; }
  const m = maat(i.stukken, i.wijzigingen), plan = mee ? kies(i.stukken, i.wijzigingen, x, { ruil: kanRuilen(s.config, x) }) : null, w = plan && wijzigingenWeg(plan, i.wijzigingen), vol = volNa(x);
  return {
    ...basis, stil: false as const, schema: mee ? gekozen : null, profiel: mee ? profielVan(gekozen) : null, /** Langer dan gekozen, want zo lang staat alles hier op slot. */ slot: x.alles !== gekozen.alles ? x.alles : 0,
    aantal: i.stukken.length, bytes: som(i.stukken), /** Eén volledige back-up van nu. */ grootte: m.grootte, wijzigingen: i.wijzigingen && { aantal: i.wijzigingen.aantal, bytes: i.wijzigingen.bytes }, telt: !!i.tellen && !i.wijzigingen, gat: !!i.wijzigingen?.gat,
    sinds: i.stukken.reduce((n, y) => Math.min(n, y.ts), Infinity) || null, nieuwste: i.stukken.reduce((n, y) => Math.max(n, y.ts), 0) || null,
    kost: kost([...i.stukken.map((y): [number, number | null] => [y.size, prijs(svc, s, y.laag)]), [i.wijzigingen?.bytes ?? 0, prijs(svc, s, "gewoon")]]),
    weg: plan && { aantal: plan.weg.length, bytes: som(plan.weg) + (w?.bytes ?? 0), wijzigingen: w?.aantal ?? null }, naarLang: plan?.naarLang.length ?? 0,
    straks: mee && m.grootte ? { jaar: straks(svc, s, x, uren, m, 365), vol: vol && vol > 380 ? { dagen: vol, ...straks(svc, s, x, uren, m, vol) } : null } : null,
  };
}
export type Plek = Awaited<ReturnType<typeof plek>>;

function losBeeld(svc: ClusterService, r: Los, nu: number) {
  const noem = plekNaam(svc);
  return {
    id: r.id, naam: r.naam, reden: r.reden, door: r.door ? getUser(r.door)?.name || getUser(r.door)?.address || null : null, gevraagd: r.gevraagd, vast: !!r.bron, moment: r.moment || null, grootte: r.grootte || null, tot: r.tot || null, laag: r.laag, slot: r.slot, gaatWeg: magWeg(r, nu),
    plekken: Object.entries(r.plekken).filter(([, p]) => p.stand !== "weg").map(([id, p]) => { const { naam, land } = noem(p.naam); return { id, naam, land, stand: p.stand, laag: p.laag ?? null, slotTot: p.slotTot ?? null, fout: p.fout ?? null, na: p.na ?? null }; }),
  };
}

/** Elke maand een back-up die niemand kan openen: de keuze, en per opslagplaats tot wanneer hij vaststaat en hoe ver de bestanden zijn. */
async function langBeeld(svc: ClusterService, nu: number) {
  if (!kanLangslot()) return null;
  const rijen = losse(svc.db!).filter((r) => r.voorNiemand && !magWeg(r, nu)), noem = plekNaam(svc);
  const plekken = await Promise.all(svc.stores.filter((s) => s.purpose === "backup" && !s.config.eigen).map(async (s) => {
    const id = kenmerk(s.config), { naam, land } = noem(s.name), er = rijen.map((r) => ({ r, p: r.plekken[id] })).filter((x) => x.p), klaar = er.find((x) => x.p.stand === "klaar"), m = klaar?.p.mee, kan = await kanSlot(s, nu) && er[0]?.p.fout !== "slot";
    return { id, naam, land, kan: kan || !!klaar, tot: klaar?.p.slotTot || null, moment: klaar?.r.moment || null, bezig: er[0]?.p.stand === "wacht", fout: er[0]?.p.fout ?? null, /** Zijn alle bestanden ook vast? `wacht`: zoveel volgen er nog. */ bestanden: !m ? "bezig" : m.mag === false ? "nee" : m.klaar ? "klaar" : m.wacht !== undefined ? "deels" : "bezig", wacht: m?.wacht ?? 0 };
  }));
  return { maanden: langslot(svc), keuzes: MAANDEN, plekken, volgende: rijen[0] ? rijen[0].gevraagd + 30 * DAG : null };
}

export async function overzicht(svc: ClusterService, nu = Date.now()) {
  const k = keuzes(svc), pol = svc.policy(), t = taakStand("backup");
  return {
    enabled: true as const, profielen: PROFIELEN, keuzes: KEUZES, uren: { nu: pol.snapshotEveryHours, eigen: k.uren, keuzes: UREN }, schema: k.standaard, profiel: profielVan(k.standaard), gekozen: k.gekozen, vanaf: k.vanaf > nu ? k.vanaf : null,
    laatste: svc.lastSnapshotAt || null, volgende: svc.lastSnapshotAt ? svc.lastSnapshotAt + pol.snapshotEveryHours * UUR : null,
    bezig: !!t.bezig || t.inRij || !!svc.db!.prepare("SELECT 1 FROM cluster_jobs WHERE type = 'snapshot' AND status IN ('pending','running')").get(),
    plekken: await Promise.all(svc.stores.map((s) => plek(svc, s, k))), los: losse(svc.db!).filter((r) => !r.voorNiemand).map((r) => losBeeld(svc, r, nu)), langslot: await langBeeld(svc, nu), hooguit: HOOGUIT,
    weggegooid: weggegooid(svc, plekNaam(svc)),
  };
}
/** Wat dit schema zou doen, voor alle opslagplaatsen die het volgen of voor die ene. */
export async function voorbeeld(svc: ClusterService, x: Schema, id: string | null) {
  const k = keuzes(svc), wie = svc.stores.filter((s) => doetMee(s) && (id ? kenmerk(s.config) === id : !k.eigen[kenmerk(s.config)]));
  return { profiel: profielVan(x), plekken: await Promise.all(wie.map((s) => plek(svc, s, k, x))) };
}

const PER_KEER = 30;
/** Alle volledige back-ups, elke één keer, met waar hij staat en waarom hij blijft. `voor`: die van vóór dat moment. */
export async function lijst(svc: ClusterService, { voor = Infinity, alleen, plek: id }: { voor?: number; alleen?: "ouder" | "los"; plek?: string }) {
  const k = keuzes(svc), noem = plekNaam(svc), los = new Map(losse(svc.db!).filter((r) => r.bestand).map((r) => [r.bestand, r])), stil: string[] = [];
  const per = new Map<string, { naam: string; at: number; grootte: number; waarom: Set<Reden>; plekken: { id: string; naam: string; land: string | null; laag: Laag; weg: boolean }[] }>();
  await Promise.all(svc.stores.filter((s) => !id || kenmerk(s.config) === id).map(async (s) => {
    const i = await inhoud(svc, s).catch(() => bekend(svc, s)), waar = noem(s.name); if (!i) return void stil.push(waar.naam);
    const x = doetMee(s) ? await echt(s, schemaVoor(k, s.config)).catch(() => null) : null, plan = x && kies(i.stukken, i.wijzigingen, x), weg = new Set(plan?.weg);
    for (const y of i.stukken) {
      const r = per.get(y.naam) ?? { naam: y.naam, at: y.ts, grootte: y.size, waarom: new Set<Reden>(), plekken: [] }; per.set(y.naam, r);
      if (x?.alles) for (const w of plan!.houd.get(y.naam) ?? []) r.waarom.add(w);
      const er = r.plekken.find((p) => p.id === kenmerk(s.config)), laag = !er || LAGEN.indexOf(y.laag) < LAGEN.indexOf(er.laag) ? y.laag : er.laag; // staat hij er twee keer, dan telt de snelste
      if (er) Object.assign(er, { laag, weg: er.weg && weg.has(y) }); else r.plekken.push({ id: kenmerk(s.config), naam: waar.naam, land: waar.land, laag, weg: weg.has(y) });
    }
  }));
  const alle = [...per.values()].filter((r) => r.at < voor && (alleen === "los" ? los.has(r.naam) : alleen === "ouder" ? [...r.waarom].some((w) => w !== "recent" && w !== "begin") : true)).sort((a, b) => b.at - a.at), dooi = await ontdooid(svc);
  return {
    aantal: alle.length, stil,
    lijst: alle.slice(0, PER_KEER).map((r) => { const l = los.get(r.naam); return { ...r, waarom: [...r.waarom], los: l ? { id: l.id, naam: l.naam, tot: l.tot || null, maand: l.voorNiemand } : null, plekken: r.plekken.map((p) => ({ ...p, dooi: dooi[`${p.id}/${r.naam}`] ?? null })) }; }),
  };
}
