/**
 * Welke telefoons mee mogen stemmen, en hoe vaak ze er zijn. Staat bij de instellingen, dus elke server met gegevens kent ze. Een telefoon staat met
 * opzet niet tussen de servers (`nodes`): hij wordt niet bijgewerkt, kost niets en wordt niet vervangen als hij stil is.
 */
import crypto from "node:crypto";
import type { Member } from "../config.js";
import type { ClusterService } from "../service.js";

export interface Telefoon { id: string; naam: string; /** Van zijn eigen sleutel bewaren we alleen dit. */ hash: string; sinds: number; /** Het toestel in de lijst met toestellen; sluit iemand dat af, dan stemt het ook niet meer. */ toestel?: string }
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
export const telefoonLeden = (svc: Kern): Member[] => telefoons(svc).map((t) => ({ id: t.id, kind: "witness", clusterUrl: `telefoon:${t.id}`, voter: false, telefoon: true }));

export function bijSleutel(svc: Kern, sleutel: string): Telefoon | undefined {
  const h = Buffer.from(hash(sleutel));
  return telefoons(svc).find((t) => t.hash.length === h.length && crypto.timingSafeEqual(Buffer.from(t.hash), h));
}

// ───────── Hoe vaak is hij er? ─────────

/** Per dag hoeveel keer gekeken, en hoeveel keer hij de hoofdserver én de reserve bereikte. */
interface Bereik { laatst: number; dagen: Record<string, [er: number, gekeken: number]> }
const geteld = new Map<string, Bereik>(); let bewaard = 0;
const dag = (t: number) => new Date(t).toISOString().slice(0, 10);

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

export interface Meting { /** Procent van de tijd dat hij er was; null als er nog te weinig gemeten is. */ procent: number | null; dagen: number; laatst: number | null }
export function meting(svc: Kern, id: string): Meting {
  const b = bereikVan(svc, id), er = Object.values(b.dagen).reduce((s, d) => s + d[0], 0), gekeken = Object.values(b.dagen).reduce((s, d) => s + d[1], 0);
  return { procent: gekeken >= 60 ? Math.floor((100 * er) / gekeken) : null, dagen: Object.keys(b.dagen).length, laatst: b.laatst || null };
}
