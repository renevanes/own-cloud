/**
 * Dubbele servers: bij een verhuizing of een grotere server (profiel.ts) draaien de oude en de nieuwe een tijdje naast elkaar. In de schatting van een hele
 * maand telt alleen wat er straks nog staat; wat er even naast draait, is een eenmalig bedrag. Leest `plaats_werk` zelf, zodat Kosten Profiel niet nodig heeft.
 */
import type { ClusterService } from "./service.js";
import type { Tijdelijk } from "./tijdelijk.js";

const DAG = 86400_000;
interface Server { nodeId: string | null; provider: string; bedrag: number | null }
export interface Verhuizing { fase: string; begonnen: number; servers: Server[]; vorige: Server[]; weg: string[]; spawn: string[] }

const per = (l: Server[], van: number, nu: number): Tijdelijk[] =>
  l.filter((s) => s.provider !== "manual" && s.bedrag).map((s) => ({ at: nu, aanbieder: s.provider, wat: "verhuizing", bedrag: (s.bedrag! / 30) * (Math.max(0, nu - van) / DAG) }));

/** Wat de oude servers kostten vanaf het moment dat de nieuwe erbij kwamen. Komt er alleen iets bij of gaat er alleen iets weg, dan draait er niets dubbel. */
export const dubbelBetaald = (w: Verhuizing, nu: number) => (w.spawn.length ? per(w.vorige.filter((s) => s.nodeId && w.weg.includes(s.nodeId)), w.begonnen, nu) : []);
/** Ging het niet door: wat de nieuwe servers kostten die weer weggaan. */
export const voorNiets = (w: Verhuizing, nu: number) => per(w.servers.filter((s) => !s.nodeId), w.begonnen, nu);

/** Wat er nu dubbel draait: de servers die weggaan, en wat ze tot nu toe extra kostten. */
export function nuDubbel(svc: Pick<ClusterService, "getSetting" | "db">, nu = Date.now()): { weg: Set<string>; kosten: Tijdelijk[] } {
  let w: Verhuizing | null = null;
  try { w = JSON.parse(svc.getSetting("plaats_werk") || "null") as Verhuizing | null; } catch { /* niets bezig */ }
  // Tot er echt een nieuwe server staat, is er niets dubbel.
  const staat = (id: string) => { try { return !!JSON.parse((svc.db!.prepare("SELECT state FROM cluster_jobs WHERE id = ?").get(id) as { state: string }).state).nodeId; } catch { return false; } };
  if (!w || !svc.db || !["bij", "kijk", "weg"].includes(w.fase) || !w.spawn?.length || !w.spawn.every(staat)) return { weg: new Set(), kosten: [] };
  return { weg: new Set(w.weg), kosten: dubbelBetaald(w, nu) };
}
