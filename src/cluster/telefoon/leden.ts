/**
 * Welke telefoons mee mogen stemmen, en hoe vaak ze er zijn. Staat bij de instellingen, dus elke server met gegevens kent ze. Een telefoon staat met
 * opzet niet tussen de servers (`nodes`): hij wordt niet bijgewerkt, kost niets en wordt niet vervangen als hij stil is.
 */
import crypto from "node:crypto";
import type { Member } from "../config.js";
import { runtime } from "../runtime.js";
import { metTelefoon } from "../stemmers.js";
import type { ClusterService } from "../service.js";

export interface Telefoon { id: string; naam: string; /** Van zijn eigen sleutel bewaren we alleen dit. */ hash: string; sinds: number; /** Het toestel in de lijst met toestellen; sluit iemand dat af, dan stemt het ook niet meer. */ toestel?: string }
/** Een server van voor deze versie weet niet dat een telefoon weer weg moet als hij stil is. Zolang er zo een meedoet, stemt er geen telefoon mee. */
export const TELEFOON_FEATURE = "telefoon-scheids-v1";
const SLEUTEL = "telefoon_scheids", BEREIK = "telefoon_bereik", DAGEN = 14;
export const HOOGSTENS = 3;
export const hash = (s: string) => crypto.createHash("sha256").update(`telefoon-scheids:${s}`).digest("hex");

type Kern = Pick<ClusterService, "db" | "getSetting" | "setSettingRaw">;
const lees = <T>(svc: Kern, k: string, anders: T): T => { try { return JSON.parse(svc.getSetting(k) || "null") ?? anders; } catch { return anders; } };

export function telefoons(svc: Kern): Telefoon[] {
  const l = lees<Telefoon[]>(svc, SLEUTEL, []);
  return l.length ? l.filter((t) => !t.toestel || !svc.db!.prepare("SELECT 1 FROM toestellen WHERE id = ? AND dicht_op IS NOT NULL").get(t.toestel)) : l;
}
export const zetTelefoons = (svc: Kern, l: Telefoon[]) => svc.setSettingRaw(SLEUTEL, JSON.stringify(l));

/** Als lid van het cluster (raft.ts). Zonder stem: die krijgt hij pas als hij en de reserve er allebei zijn (stem.ts). */
export function telefoonLeden(svc: Kern): Member[] {
  const l = telefoons(svc);
  return !l.length || runtime.featureMissing(TELEFOON_FEATURE) ? [] : l.map((t) => ({ id: t.id, kind: "witness", clusterUrl: `telefoon:${t.id}`, voter: false, telefoon: true }));
}

export function bijSleutel(svc: Kern, sleutel: string): Telefoon | undefined {
  const h = Buffer.from(hash(sleutel));
  return telefoons(svc).find((t) => t.hash.length === h.length && crypto.timingSafeEqual(Buffer.from(t.hash), h));
}

// ───────── Hoe vaak is hij er? ─────────

/** Per dag hoeveel keer gekeken, en hoeveel keer hij de hoofdserver én de reserve bereikte. */
interface Bereik { laatst: number; dagen: Record<string, [er: number, gekeken: number]> }
const geteld = new Map<string, Bereik>(); let bewaard = 0;
const dag = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Zo vaak telt de leider (service.ts). */
export const TELT_MS = 10_000;
/** Elke paar tellen door de leider; hooguit eens per kwartier naar de database, want elke wijziging gaat ook naar de andere servers. */
export function telBereik(svc: ClusterService, nu = Date.now()) {
  const l = telefoons(svc); if (!l.length) return;
  const er = svc.raft.telefoonsEr();
  for (const { id } of l) {
    const b = geteld.get(id) ?? { laatst: 0, dagen: {} }, d = (b.dagen[dag(nu)] ??= [0, 0]);
    d[1]++; if (er.has(id)) { d[0]++; b.laatst = nu; } geteld.set(id, b);
  }
  if (!bewaard) bewaard = nu;
  if (nu - bewaard < 15 * 60_000) return;
  bewaard = nu; svc.setSettingRaw(BEREIK, JSON.stringify(Object.fromEntries(l.map(({ id }) => [id, bereikVan(svc, id)])))); geteld.clear();
}

/** Wat er bewaard is met wat er sindsdien geteld werd. */
function bereikVan(svc: Kern, id: string): Bereik {
  const b = lees<Record<string, Bereik>>(svc, BEREIK, {})[id] ?? { laatst: 0, dagen: {} }, n = geteld.get(id), dagen = structuredClone(b.dagen);
  for (const [d, [er, gekeken]] of Object.entries(n?.dagen ?? {})) dagen[d] = [er + (dagen[d]?.[0] ?? 0), gekeken + (dagen[d]?.[1] ?? 0)];
  return { laatst: Math.max(b.laatst, n?.laatst ?? 0), dagen: Object.fromEntries(Object.entries(dagen).sort().slice(-DAGEN)) };
}

export interface Meting { /** Procent van de tijd dat hij er was; null als er nog te weinig gemeten is. */ procent: number | null; dagen: number; /** Zo lang is er samen gemeten. */ uren: number; laatst: number | null }
export function meting(svc: Kern, id: string): Meting {
  const b = bereikVan(svc, id), er = Object.values(b.dagen).reduce((s, d) => s + d[0], 0), gekeken = Object.values(b.dagen).reduce((s, d) => s + d[1], 0);
  return { procent: gekeken >= 60 ? Math.floor((100 * er) / gekeken) : null, dagen: Object.keys(b.dagen).length, uren: Math.floor((gekeken * TELT_MS) / 3600e3), laatst: b.laatst || null };
}

/** Voor Gezondheid: doet de gekoppelde telefoon mee, en zo niet, hoeveel uur is hij al stil? */
export function telefoonGezond(svc: ClusterService) {
  const l = telefoons(svc); if (!l.length || !metTelefoon(svc.raft.servers.map((m) => ({ ...m, voter: true })))) return null;
  const laatst = Math.max(...l.map((t) => meting(svc, t.id).laatst ?? t.sinds));
  return { stemt: !!svc.raft.stemtTelefoon, stilH: (Date.now() - laatst) / 3600e3 };
}

/** Zoveel procent van de tijd, een dag lang gemeten: dan mag een telefoon een server vervangen. */
export const GOED = 90, GEMETEN_UREN = 24;
const goed = (m: Meting) => m.uren >= GEMETEN_UREN && (m.procent ?? 0) >= GOED;
/** Voor de afweging van Profiel. Beslist hij al mee, dan heeft hij niets meer te bewijzen. */
export function telefoonstand(svc: ClusterService) {
  const l = telefoons(svc); if (!l.length) return { gekoppeld: false, klaar: false };
  const er = svc.raft.telefoonsEr();
  return { gekoppeld: true, klaar: !!svc.raft.stemtTelefoon || l.some((t) => er.has(t.id) && (process.env.CLUSTER_FAST === "1" || goed(meting(svc, t.id)))) };
}
