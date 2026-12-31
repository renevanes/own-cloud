/**
 * De vijf vragen die de back-uptests beantwoorden, elk met een eigen test en een eigen ritme:
 *  - compleet: is alles er? De lijst van je cloud naast wat er in elke opslagplaats staat; er wordt niets opgehaald (backupcontrole.ts).
 *  - heel: is alles nog heel? Elke dag een deel echt ophalen en nakijken, zodat binnen de gekozen tijd alles aan de beurt komt (backupheel.ts).
 *  - terug: krijg ik mijn cloud terug? Alles terughalen uit één opslagplaats, om de beurt (backuptest.ts, de opdracht `drill`).
 *  - ramp: kan het ook als al mijn servers weg zijn? Een oefening op tijdelijke servers (oefening/). Tests die iemand vanaf GitHub start (buitentest.ts) staan
 *    erbij, maar tellen niet mee voor het ritme.
 *  - hack: kan het ook als iemand inbreekt en mijn back-up probeert te vernielen? In een tijdelijke map in elke back-up, zonder servers (hackoefening.ts).
 *
 * Het ritme volgt het profiel, en de eigenaar kan het per doel anders zetten. Er wordt steeds gekeken naar de opslagplaatsen van dat moment: komt er een
 * bij, dan is die meteen aan de beurt, en pas na een volledige proef telt hij als bewezen. Elke uitslag zegt hoe je cloud er toen uitzag.
 */
import type Database from "better-sqlite3";
import { VERSION } from "../version.js";
import type { Policy } from "./config.js";
import type { ClusterService } from "./service.js";
import { kenmerk, type StoreConfig } from "./stores.js";
import { heeftInhoud, plekLeeg } from "./testuitslag.js";
import type { Over } from "./weggegooid.js";

export const DOELEN = ["compleet", "heel", "terug", "ramp", "hack"] as const;
export type Doel = (typeof DOELEN)[number];
const UUR = 3600e3, DAG = 24 * UUR;

/** In dagen. `standaard`: bij een zuinig, een gewoon en een streng profiel. Bij `heel` is het de tijd waarin alles een keer is nagekeken. 0 = nooit vanzelf. */
export const RITME: Record<Doel, { standaard: [number, number, number]; keuzes: number[] }> = {
  compleet: { standaard: [7, 1, 1], keuzes: [1, 3, 7, 14] },
  heel: { standaard: [90, 30, 14], keuzes: [14, 30, 60, 90, 180] },
  terug: { standaard: [60, 30, 14], keuzes: [14, 30, 60, 90, 180] },
  ramp: { standaard: [180, 90, 90], keuzes: [30, 90, 180, 365, 0] },
  hack: { standaard: [90, 90, 90], keuzes: [30, 90, 180, 365, 0] },
};
/** Zo heet een uitslag in cluster_events. */
export const SOORT: Record<Doel, string> = { compleet: "proef.compleet", heel: "proef.heel", terug: "drill", ramp: "drill-buiten", hack: "proef.hack" };
export const SOORTEN = Object.values(SOORT);
const EIGEN = "backup_ritme";
/** Zo lang wacht je cloud na de eerste, tweede, derde en vierde keer op rij dat het niet goed was. Een test haalt soms alles op, en dat kan verkeer kosten. */
const WACHT = [UUR, 6 * UUR, DAG, 3 * DAG];

type Bron = Pick<ClusterService, "getSetting" | "policy">;
/** Hoe streng het profiel test: 0 zuinig, 1 gewoon, 2 streng. Af te lezen aan het beleid, dat ook oudere servers kennen. */
const streng = ({ drillEveryDays: d }: Pick<Policy, "drillEveryDays">) => (d >= 14 ? 0 : d >= 7 ? 1 : 2);
export const standaard = (doel: Doel, pol: Pick<Policy, "drillEveryDays">) => RITME[doel].standaard[streng(pol)];
export function eigenRitme(svc: Pick<ClusterService, "getSetting">): Partial<Record<Doel, number>> {
  try { const l = JSON.parse(svc.getSetting(EIGEN) || "{}") as Partial<Record<Doel, number>>; return Object.fromEntries(DOELEN.filter((d) => RITME[d].keuzes.includes(l[d]!)).map((d) => [d, l[d]])); } catch { return {}; }
}
/** Elke hoeveel dagen dit doel nu aan de beurt is. */
export const ritme = (svc: Bron, doel: Doel) => eigenRitme(svc)[doel] ?? standaard(doel, svc.policy());
/** `null`: weer volgens het profiel. */
export function zetRitme(svc: Pick<ClusterService, "getSetting" | "setSettingRaw">, doel: Doel, dagen: number | null) {
  const { [doel]: _, ...rest } = eigenRitme(svc);
  svc.setSettingRaw(EIGEN, JSON.stringify(dagen === null ? rest : { ...rest, [doel]: dagen }));
}

// ───────── Uitslagen ─────────

/** goed; mis; leeg = er viel niets te bewijzen; wacht = deze opslagplaats wordt nog gevuld; stil = hij gaf geen antwoord. */
export type Uit = "goed" | "mis" | "leeg" | "wacht" | "stil";
/** Hoe je cloud eruitzag toen er getest werd. */
export interface Toen { versie: string; servers: number; opslag: number; profiel?: string }
/** zonder = hij bewaart geen oude versies; zicht = je cloud mag ze daar niet zien; wisbaar = je servers kunnen ze voorgoed wissen; kwijt = niet alles kwam terug. */
export type HackWaarom = "zonder" | "zicht" | "wisbaar" | "kwijt";
/** Wat er uit één opslagplaats kwam. */
export interface DoelRij {
  store: string; kenmerk: string; ok: boolean; stand: Uit; durationMs: number; toen?: Toen;
  /** Zoveel bestanden zijn vergeleken of nagekeken. */ totaal: number;
  mist: number; stuk: number; /** Weer goed neergezet, en daarna nog eens nagekeken. */ hersteld?: number; /** Nog onderweg naar deze opslag; dat is gewoon. */ onderweg?: number;
  /** Zoveel wijzigingen liep hij achter. */ achter?: number; /** In het archief van de aanbieder, dus nu niet te lezen. */ archief?: number; /** Bij `heel`: staat waar lezen geld kost, en is daar deze keer overgeslagen. */ later?: number; bytes?: number; melding?: string;
  /** Bij `hack`: waarom deze plek niet meetelt of niet goed was. */ waarom?: HackWaarom;
  /** Bij `compleet`: wat er nog staat van wat weggegooid is. */ over?: Over;
}
export const niveau = (rijen: Pick<DoelRij, "stand">[]) => (rijen.some((r) => r.stand === "mis") ? "error" : rijen.length && rijen.every((r) => r.stand === "goed") ? "info" : "warn");
/** Bij `hack` is één back-up die het doorstaat genoeg; wat niet mee kan doen maakt het niet slechter. */
export const niveauHack = (rijen: Pick<DoelRij, "stand">[]) => (rijen.some((r) => r.stand === "mis") ? "error" : rijen.some((r) => r.stand === "stil") || !rijen.some((r) => r.stand === "goed") ? "warn" : "info");
export function toen(svc: Pick<ClusterService, "nodes" | "stores" | "getSetting">): Toen {
  let profiel: string | undefined; try { profiel = (JSON.parse(svc.getSetting("plaats_voorkeur") || "null") as { profiel?: string } | null)?.profiel; } catch { /* geen keuze */ }
  return { versie: VERSION(), servers: svc.nodes("status = 'ready' AND kind = 'data'").length, opslag: svc.stores.length, ...(profiel ? { profiel } : {}) };
}

interface Rij { oefening?: unknown; store?: string; kenmerk?: string; ok?: unknown; stand?: Uit; durationMs?: number; leeg?: unknown; detail?: unknown; blobs?: { total?: number } | null }
/** De laatste uitslagen van een doel, de nieuwste eerst. */
const gebeurd = (db: Database.Database, doel: Doel, hooguit = 200) => uitslagen<Rij>(db, SOORT[doel], hooguit);
export function uitslagen<R>(db: Database.Database, soort: string, hooguit: number): { ts: number; level: string; rijen: R[] }[] {
  return (db.prepare("SELECT ts, level, data FROM cluster_events WHERE kind = ? ORDER BY id DESC LIMIT ?").all(soort, hooguit) as { ts: number; level: string; data: string | null }[]).map(({ ts, level, data }) => {
    let rijen: R[] = []; try { const l = JSON.parse(data ?? "[]"); if (Array.isArray(l)) rijen = l; } catch { /* alleen of hij lukte is bewaard */ }
    return { ts, level, rijen };
  });
}
const uitVan = (r: Rij): Uit => r.stand ?? (!r.ok ? "mis" : plekLeeg(r) ? "leeg" : "goed");

export interface PlekStand { store: string; /** Voor het laatst bewezen. */ gelukt: number | null; /** Toen begon die test; wat daarna veranderde is nog niet bewezen. */ vanaf: number | null; laatst: { at: number; uit: Uit } | null; /** Mislukt sinds de laatste keer dat het goed was. */ mis: number }
/** Per opslagplaats van nu wat er over dit doel bekend is. Een opslag met dezelfde naam op een andere plek telt niet mee. */
export function perPlek(svc: Pick<ClusterService, "db"> & { stores: { name: string; config: StoreConfig }[] }, doel: Doel): PlekStand[] {
  const alles = gebeurd(svc.db!, doel);
  return svc.stores.map(({ name, config }) => {
    const uit: PlekStand = { store: name, gelukt: null, vanaf: null, laatst: null, mis: 0 }, k = kenmerk(config);
    for (const g of alles) {
      const r = g.rijen.find((x) => x.store === name && (!x.kenmerk || x.kenmerk === k)); if (!r) continue;
      const u = uitVan(r); uit.laatst ??= { at: g.ts, uit: u };
      if (u === "goed") { uit.gelukt = g.ts; uit.vanaf = g.ts - (r.durationMs ?? 0); break; }
      if (u === "mis") uit.mis++;
    }
    return uit;
  });
}

// ───────── Wanneer ─────────

/** Zo lang wachten na de zoveelste keer op rij dat het niet goed was, en nooit langer dan het gewone ritme. */
const later = (keer: number, gewoon: number) => Math.min(WACHT[keer - 1] ?? gewoon, gewoon);

/** Wanneer `compleet` of `heel` weer aan de beurt is; 0 = nu. Een opslagplaats die nog niet eerder is nagekeken wacht nergens op. */
export function volgende(svc: Bron & Parameters<typeof perPlek>[0], doel: "compleet" | "heel"): number {
  const alles = gebeurd(svc.db!, doel, 20), laatste = alles[0], gewoon = (doel === "heel" ? 1 : ritme(svc, doel)) * DAG;
  if (!laatste || svc.stores.some((s) => !laatste.rijen.some((r) => r.store === s.name && r.kenmerk === kenmerk(s.config)))) return 0;
  if (laatste.level === "info") return laatste.ts + gewoon;
  const goed = alles.findIndex((g) => g.level === "info");
  return laatste.ts + later(goed < 0 ? alles.length : goed, gewoon);
}

/**
 * Welke opslagplaats aan de beurt is voor de volledige proef, en vanaf wanneer. Eerst wat nog nooit bewezen is (zodra alles er staat), dan wat de laatste
 * keer misging, en verder om de beurt degene die het langst geleden is. Er is er dus één per keer: bij drie plekken komt elke plek om de drie keer.
 */
export function beurt(svc: Bron & Parameters<typeof perPlek>[0]): { store: string; at: number } | null {
  if (!svc.stores.length || !heeftInhoud(svc.db!)) return null;
  const gewoon = ritme(svc, "terug") * DAG, plekken = perPlek(svc, "terug"), er = perPlek(svc, "compleet");
  const laatst = Math.max(0, ...plekken.map((p) => p.gelukt ?? 0)), oudste = plekken.filter((p) => p.gelukt).sort((a, b) => a.gelukt! - b.gelukt!)[0];
  const kan = plekken.flatMap((p) => {
    if (p.laatst?.uit === "mis") return [{ store: p.store, at: p.laatst.at + later(p.mis, gewoon), rang: 1 }];
    if (!p.gelukt) return er.find((x) => x.store === p.store)!.laatst?.uit === "goed" ? [{ store: p.store, at: p.laatst ? p.laatst.at + DAG : 0, rang: 0 }] : [];
    return p === oudste ? [{ store: p.store, at: laatst + gewoon, rang: 2 }] : [];
  });
  const [eerst] = kan.sort((a, b) => a.at - b.at || a.rang - b.rang);
  return eerst ? { store: eerst.store, at: eerst.at } : null;
}
/**
 * Wanneer je cloud weer oefent op tijdelijke servers (oefening/regie.ts); 0 = nu, null = nooit vanzelf. Alleen oefeningen van je cloud zelf tellen, geen test
 * van buiten. Ging het mis, dan een dag en drie dagen later opnieuw: elke keer kost geld. `gestopt`: toen zette de eigenaar er een stop op.
 */
export function volgendeOefening(svc: Bron & Pick<ClusterService, "db">, gestopt = 0): number | null {
  return naOefening(ritme(svc, "ramp"), gebeurd(svc.db!, "ramp").filter((g) => g.rijen[0]?.oefening), gestopt);
}
/** Hetzelfde voor elke oefening die geld kost: `l` zijn de uitslagen, de nieuwste eerst. */
export function naOefening(dagen: number, l: { ts: number; level: string }[], gestopt = 0): number | null {
  const goed = l.findIndex((g) => g.level === "info");
  if (!dagen) return null;
  const na = goed === 0 ? dagen * DAG : Math.min([DAG, 3 * DAG][(goed < 0 ? l.length : goed) - 1] ?? Infinity, dagen * DAG);
  return Math.max(l.length ? l[0].ts + na : 0, gestopt && gestopt + dagen * DAG);
}
/** Wanneer de hackoefening weer aan de beurt is, voor deze back-ups; 0 = nu, null = nooit vanzelf. Een back-up die er nog niet bij was, is meteen aan de beurt. */
export function volgendeHack(svc: Bron & Pick<ClusterService, "db">, plekken: { name: string; config: StoreConfig }[]): number | null {
  const l = gebeurd(svc.db!, "hack", 20), dagen = ritme(svc, "hack");
  if (!dagen || !plekken.length) return null;
  return plekken.some((s) => !l[0]?.rijen.some((r) => r.store === s.name && r.kenmerk === kenmerk(s.config))) ? 0 : naOefening(dagen, l);
}
/** De plek voor "Nu testen": wie aan de beurt is, en anders gewoon de eerste. */
export const nuAanDeBeurt = (svc: Parameters<typeof beurt>[0]) => beurt(svc)?.store ?? svc.stores[0]?.name;

/** Wat Gezondheid erover zegt: staat er nu een plek op mislukt, dan die, en anders de laatste keer dat het lukte. */
export function volledigeProef(svc: Parameters<typeof perPlek>[0]): { mis: PlekStand[]; nooit: PlekStand[]; laatst: number | null } {
  const l = perPlek(svc, "terug");
  return { mis: l.filter((p) => p.laatst?.uit === "mis"), nooit: l.filter((p) => !p.gelukt), laatst: Math.max(0, ...l.map((p) => p.gelukt ?? 0)) || null };
}
