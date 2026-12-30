/**
 * De instellingen van je cloud zelf: wat de kluis op je telefoon of computer ervan mag weten, en de kopie in elke opslagplaats (`admin-config.enc`).
 *
 * Vroeger schreef alleen de console die kopie. Koppelde je daarna in de app een opslag of aanbieder, dan stond die er niet in, en kwam een cloud
 * die helemaal weg was terug met de instellingen van toen. Nu houdt de leider hem zelf bij, binnen een minuut na elke wijziging. Wat alleen de
 * console weet (`console`) blijft staan zoals het was. De sleutel van je herstelblad kent je cloud niet, dus `kluis.enc` kan hij niet maken.
 */
import { consoleSettings, zonderSterk } from "./admin.js";
import { beheerUit, maakBasis, standVan, type Basis, type Beheer } from "./beheerstand.js";
import type { ClusterConfig } from "./config.js";
import { openJson, sealJson } from "./crypto.js";
import type { ClusterService } from "./service.js";

const NAAM = "admin-config.enc", NAKIJKEN_MS = 6 * 3600e3;
type Console = NonNullable<Parameters<typeof consoleSettings>[0]["console"]> & { gelijk?: Basis; step?: string; done?: boolean; keyConfirmed?: boolean; domainMode?: string; kluisVan?: { id: string; at: number } };
export type BeheerConfig = ClusterConfig & { console: Console };

/** Hoe het er nu voor staat, met wat je in de app veranderde. */
export const beheerNu = (svc: ClusterService): Beheer => ({ ...beheerUit(svc.cfg), policy: svc.policy() });

/** Wat de console anders alleen uit zijn eigen kluis weet. Je kunt het ook in de app veranderd hebben. */
function consoleDeel(svc: ClusterService, was?: Console): Console {
  const g = (k: string) => svc.getSetting(k) ?? "", budget = Number(g("budget_month"));
  const extra = was?.extraDns ?? ((): unknown[] => { try { return (JSON.parse(g("extra_dns") || "[]") as { value?: string }[]).filter((x) => x.value); } catch { return []; } })();
  return { step: "klaar", done: true, keyConfirmed: true, domainMode: "own", ...was,
    mailRelay: g("mail_relay"), spfExtra: g("spf_extra"), alertEmail: g("alert_email") || was?.alertEmail || "", extraDns: extra,
    ...(Number(g("max_users")) ? { maxUsers: Number(g("max_users")) } : {}), ...(g("budget_month") && budget >= 0 ? { budget } : {}) };
}

/** De instellingen zoals ze in een kluis horen; `was` is de kopie die er al stond. */
export function beheerConfig(svc: ClusterService, was: BeheerConfig | null, nu = Date.now()): BeheerConfig {
  const { cluster, masterKey, clusterPort, domain, appEnv, image } = svc.cfg, b = beheerNu(svc);
  const c: BeheerConfig = { nodeId: "beheer", kind: "data", advertise: { clusterUrl: "" }, seeds: [], image, appEnv, ...was, cluster, masterKey, clusterPort, herkomst: svc.cfg.herkomst, vorigeGeheimen: svc.cfg.vorigeGeheimen, ...(domain ? { domain } : {}), ...b, console: consoleDeel(svc, was?.console) };
  c.console.gelijk = maakBasis(b, consoleSettings(c), nu);
  return zonderSterk(c);
}

const lees = async (svc: ClusterService, s: ClusterService["stores"][number]): Promise<BeheerConfig | null | undefined> => {
  let b: Buffer | null;
  try { b = await s.getBuffer(NAAM); } catch { return undefined; } // geeft geen antwoord: de volgende keer
  try { return b ? openJson<BeheerConfig>(svc.keys.manifest!, b, "admin-config") : null; } catch { return null; }
};
/** De nieuwste kopie die er nu staat, en per opslag wat er stond. */
export async function leesKopieen(svc: ClusterService) {
  const daar = await Promise.all(svc.stores.map(async (s) => ({ s, kopie: await lees(svc, s) })));
  const nieuwste = daar.map((d) => d.kopie).filter((k) => !!k).sort((a, b) => (b!.console?.gelijk?.at ?? 0) - (a!.console?.gelijk?.at ?? 0))[0] ?? null;
  return { daar, nieuwste };
}

/** Schrijft er al een nieuwere cloud in deze opslag? Dan is dit een oude server die terugkwam, en blijft hij van de instellingen af. */
async function ingehaald(svc: ClusterService) {
  const terms = await Promise.all(svc.stores.map(async (s) => { try { return openJson<{ term?: number }>(svc.keys.manifest!, (await s.getBuffer("manifest.enc"))!, "manifest").term ?? 0; } catch { return 0; } }));
  return Math.max(0, ...terms) > svc.raft.term;
}

const gedaan = new WeakMap<ClusterService, { stand: string; at: number }>(), bezig = new WeakSet<ClusterService>();
/** Loopt elke minuut op de leider; kijkt alleen in de opslag als er hier iets veranderde, of als het een paar uur geleden is. */
export async function beheerRonde(svc: ClusterService, nu = Date.now()): Promise<number> {
  if (!svc.raft.isLeader() || !svc.db || !svc.keys.manifest || !svc.stores.length || svc.cfg.adminOverride || svc.cfg.oefening || bezig.has(svc)) return 0;
  const over = !!svc.cfg.herkomst?.length, stand = `${standVan(beheerNu(svc))}${over ? "+vorige" : ""}`, g = gedaan.get(svc);
  if (g?.stand === stand && nu - g.at < NAKIJKEN_MS) return 0;
  bezig.add(svc);
  try {
    const [{ daar, nieuwste }, oud] = await Promise.all([leesKopieen(svc), ingehaald(svc)]);
    if (oud || !svc.raft.isLeader()) return 0;
    const c = beheerConfig(svc, nieuwste, nu), goed = standVan(beheerUit(c)), body = sealJson(svc.keys.manifest, c, "admin-config");
    let n = 0, mis = false;
    for (const { s, kopie } of daar) {
      if (kopie === undefined) { mis = true; continue; }
      if (kopie?.console?.gelijk && kopie.stores && !!kopie.herkomst?.length === over && standVan(beheerUit(kopie)) === goed) continue;
      await s.put(NAAM, body).then(() => n++, () => { mis = true; });
    }
    if (!mis) gedaan.set(svc, { stand, at: nu });
    return n;
  } finally { bezig.delete(svc); }
}
