/**
 * De vaste ronde van de back-uptests: welk doel (backupdoelen.ts) is aan de beurt? Eén test tegelijk, en altijd naast de hoofdlus.
 *
 * Bijwerken en testen wachten niet op elkaar. Een update gaat voor: loopt er een, dan begint er geen test, en een test die loopt stopt. Daarna gaat hij
 * verder waar dat kan: vakken die al nagekeken waren tellen mee (backupheel.ts), en van een volledige proef tellen de bestanden mee maar begint het
 * terughalen opnieuw, zodat de uitslag bij één versie hoort (backuptest.ts).
 */
import { adem, zwaar, zwaarRonde } from "../druk.js";
import { controleer, type Ronde } from "./backupcontrole.js";
import { beurt, niveau, niveauHack, nuAanDeBeurt, SOORT, toen, volgende, volgendeHack, type Doel, type DoelRij } from "./backupdoelen.js";
import { kijkDeelNa } from "./backupheel.js";
import { lopendeTest } from "./backuptest.js";
import { isNotLeader } from "./fence.js";
import { hackPlekken, oefenInbraak } from "./hackoefening.js";
import { createJob } from "./jobs.js";
import { beginOverstap, volgendeOverstap } from "./oefening/overstap.js";
import { beginOefening, volgendeKeer } from "./oefening/regie.js";
import type { ClusterService } from "./service.js";
import { laatstGelukt } from "./testuitslag.js";
import { dunRonde } from "./uitdunronde.js";
import { wisRonde } from "./weggegooidronde.js";

export type LichtDoel = "compleet" | "heel" | "hack";
/** De test die nu loopt; `at` is de laatste keer dat we iets hoorden. */
export interface Lopend { doel: LichtDoel; begin: number; at: number; store?: string; gedaan?: number; van?: number }
const SETTING = "backup_bezig", BEWAAR_MS = 60_000, STIL_MS = 5 * BEWAAR_MS;
const bezig = new WeakMap<ClusterService, Lopend>();

/** De test moet stoppen: de leiding is weg of er begint een update. Dat is geen uitslag. */
class Gestopt extends Error {}
const update = (svc: ClusterService) => !!svc.db!.prepare("SELECT 1 FROM cluster_jobs WHERE type = 'update' AND status IN ('pending','running')").get();

/** Welke lichte test nu loopt. Op de leider weten we het precies; een andere server leest wat de leider elke minuut opschrijft. */
export function lopend(svc: ClusterService, nu = Date.now()): Lopend | null {
  const hier = bezig.get(svc); if (hier) return hier;
  try { const l = JSON.parse(svc.getSetting(SETTING) || "null") as Lopend | null; return l && nu - l.at < STIL_MS ? l : null; } catch { return null; }
}

/** Elke tien minuten, op de leider. Wacht nergens op. */
export function backupRonde(svc: ClusterService, nu = Date.now()) {
  if (!svc.db || bezig.has(svc) || svc.getSetting("cluster_mode") === "sleeping" || !svc.stores.length || lopendeTest(svc.db) || update(svc) || svc.cfg.herkomst?.length) return; // staat nog niet alles in de nieuwe opslag, dan valt er niets te testen
  for (const doel of ["compleet", "heel"] as const) if (volgende(svc, doel) <= nu) return void doe(svc, doel, true);
  const b = beurt(svc);
  if (b && b.at <= nu) return void createJob(svc, "drill", { stores: [b.store] });
  if ((hackBeurt(svc) ?? Infinity) <= nu) return void doe(svc, "hack", true);
  void oefenBeurt(svc, nu).catch((e) => { if (!isNotLeader(e)) console.error("oefening:", (e as Error).message); });
}
/** De hackoefening begint pas als een volledige test van de back-up hier geslaagd is: eerst moet het gewone werken. */
export const hackBeurt = (svc: ClusterService) => ((laatstGelukt(svc.db!) ?? 0) > (svc.cfg.opvolging ?? 0) ? volgendeHack(svc, hackPlekken(svc.stores)) : null);
/**
 * De twee oefeningen op tijdelijke servers, nooit tegelijk. Die zonder je servers gaat voor: staat hij binnen een dag gepland, dan wacht de andere daarop.
 * Kan hij nu niet beginnen, dan houdt dat de andere niet op. Een nieuwe cloud, of een die net ergens anders verderging, gaat niet meteen oefenen: eerst
 * moet een volledige test van de back-up hier geslaagd zijn.
 */
export async function oefenBeurt(svc: ClusterService, nu: number) {
  const ramp = volgendeKeer(svc), overstap = (laatstGelukt(svc.db!) ?? 0) > (svc.cfg.opvolging ?? 0) ? volgendeOverstap(svc) : null;
  if (ramp !== null && ramp <= nu && !(await beginOefening(svc, true))) return;
  if (overstap !== null && overstap <= nu && !(ramp !== null && ramp > nu && ramp - nu < 864e5)) await beginOverstap(svc, true);
}

/** De knop "Nu testen". Geeft terug of er iets begon; loopt er al een lichte test, dan niet. */
export function testNu(svc: ClusterService, doel: Exclude<Doel, "ramp">, store?: string): boolean {
  if (doel === "terug") { const s = svc.stores.some((x) => x.name === store) ? store : nuAanDeBeurt(svc); if (!s) return false; createJob(svc, "drill", { stores: [s] }); return true; }
  if (bezig.has(svc) || update(svc)) return false;
  void doe(svc, doel, false);
  return true;
}

const TITEL: Record<Exclude<LichtDoel, "hack">, [goed: string, mis: string, anders: string]> = {
  compleet: ["Back-up vergeleken: alles staat op elke opslagplaats", "Back-up vergeleken: er klopt iets niet bij", "Back-up vergeleken, maar nog niet compleet bij"],
  heel: ["Een deel van je back-up nagekeken: alles is heel", "Een deel van je back-up nagekeken: er is iets stuk of weg bij", "Een deel van je back-up nakijken lukte nog niet bij"],
};
function melding(doel: LichtDoel, rijen: DoelRij[]) {
  if (doel === "hack") {
    const n = niveauHack(rijen), wie = (s: DoelRij["stand"]) => rijen.filter((r) => r.stand === s).map((r) => r.store).join(", ");
    return n === "info" ? `Hackoefening: alles kwam terug uit ${wie("goed")}` : n === "error" ? `Hackoefening: je back-up kan nog niet tegen een inbraak bij ${wie("mis")}` : wie("stil") ? `Hackoefening: nog geen uitslag van ${wie("stil")}` : "Hackoefening: geen van je back-ups bewaart oude versies";
  }
  const n = niveau(rijen), hersteld = rijen.reduce((a, r) => a + (r.hersteld ?? 0), 0);
  if (n === "info") return TITEL[doel][0] + (hersteld ? `. Opnieuw neergezet omdat ze stuk of weg waren: ${hersteld} bestanden` : "");
  if (rijen.every((r) => r.stand === "leeg" || r.stand === "goed")) return "Back-up vergeleken: je cloud is nog leeg, dus er viel niets te testen";
  return `${TITEL[doel][n === "error" ? 1 : 2]} ${rijen.filter((r) => (n === "error" ? r.stand === "mis" : r.stand !== "goed")).map((r) => r.store).join(", ")}`;
}

/** Exporteren is voor de tests: die wachten op de uitslag. */
export async function doe(svc: ClusterService, doel: LichtDoel, vanzelf: boolean): Promise<DoelRij[] | null> {
  const nu: Lopend = { doel, begin: Date.now(), at: Date.now() }; let bewaard = 0, gekeken = 0, halt = false;
  const bewaar = (l: Lopend | null) => { if (svc.raft.isLeader()) svc.setSettingRaw(SETTING, l ? JSON.stringify(l) : ""); };
  const stop = () => { if (!halt && Date.now() - gekeken > 500) { gekeken = Date.now(); halt = !svc.raft.isLeader() || !svc.db || update(svc); } return halt; };
  const ronde: Ronde = {
    tussendoor: async () => { await adem(stop); if (stop()) throw new Gestopt(); if (Date.now() - bewaard > BEWAAR_MS) { bewaard = nu.at = Date.now(); bewaar(nu); } },
    ver: (store, gedaan, van) => Object.assign(nu, { store, gedaan, van }),
  };
  bezig.set(svc, nu);
  try {
    return await (vanzelf ? zwaarRonde : zwaar)("backuptest", async () => {
      const rijen = await (doel === "compleet" ? controleer(svc, ronde) : doel === "heel" ? kijkDeelNa(svc, ronde, !vanzelf) : oefenInbraak(svc, ronde)), t = toen(svc);
      if (!svc.raft.isLeader()) return null;
      svc.event(SOORT[doel], melding(doel, rijen), (doel === "hack" ? niveauHack : niveau)(rijen), rijen.map((r) => ({ ...r, toen: t })));
      svc.timers.drillCheck = 0; // meteen kijken of er nog iets aan de beurt is
      if (doel === "compleet") await dunRonde(svc, rijen).catch((e) => { if (!isNotLeader(e)) console.error("oude back-ups uitdunnen:", (e as Error).message); });
      if (doel === "compleet") await wisRonde(svc, rijen).catch((e) => { if (!isNotLeader(e)) console.error("weggegooide bestanden wissen:", (e as Error).message); });
      return rijen;
    }) ?? null;
  } catch (e) {
    if (!(e instanceof Gestopt) && !isNotLeader(e)) console.error("back-up nakijken:", (e as Error).message);
    return null;
  } finally { bezig.delete(svc); try { if (bewaard) bewaar(null); } catch (e) { if (!isNotLeader(e)) console.error("back-up nakijken:", (e as Error).message); } }
}
