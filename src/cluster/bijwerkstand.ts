/**
 * Hoe ver de cloud is met zichzelf bijwerken, voor de strook onderin de webapp (web/features/bijwerken.js). Leest alleen de
 * update-taak (updates.ts) uit de eigen database, dus elke server kan antwoorden, ook als de leiding net wisselt.
 */
import { db } from "../db.js";
import { place } from "./places.js";
import { loopt, proefDuur } from "./proef.js";
import { updateTaak, voortgang, type Voortgang } from "./voortgang.js";
import type { NodeRow } from "./service.js";

export interface BijwerkStand {
  versie: string | null;
  /** De eigenaar koos zelf voor een eerdere versie. */
  terug?: true;
  /** Zoveel milliseconden bezig, en zo lang duurde het de laatste keren (het midden daarvan). */
  bezig: number; meestal: number | null;
  klaar: number; totaal: number;
  /** Hoe ver hij is, en hoeveel milliseconden het ongeveer nog duurt (voortgang.ts). */
  procent: number; nog: number;
  /** Een andere server neemt het over terwijl er een opnieuw start: de cloud blijft bereikbaar. */
  reserve: boolean;
  /** Alleen voor de eigenaar: per server. */
  servers?: { naam: string; stand: "klaar" | "bezig" | "wacht" | "stil" }[];
  /** Alleen voor de eigenaar: wat hij nu doet. */
  nu?: Voortgang["nu"];
}

const lees = (s: string): Record<string, any> => { try { return JSON.parse(s) ?? {}; } catch { return {}; } };

/** null = er loopt geen update, of hij wacht terwijl de reserve proefdraait (proef.ts): daar merk je niets van. */
export function bijwerkStand(eigenaar: boolean, nu = Date.now()): BijwerkStand | null {
  const taak = updateTaak();
  if (!taak) return null;
  const p = lees(taak.params), s = lees(taak.state), stil: string[] = s.stil ?? [];
  if (loopt(s.proef)) return null;
  const servers = db.prepare("SELECT * FROM nodes WHERE status = 'ready'").all() as NodeRow[], mee = servers.filter((n) => !stil.includes(n.id));
  // Tot de rij gemaakt is, moet elke server nog.
  const rij: string[] = Array.isArray(s.queue) ? s.queue : mee.map((n) => n.id);
  const duren = (db.prepare("SELECT updated - created AS ms, state FROM cluster_jobs WHERE type = 'update' AND status = 'done' ORDER BY created DESC LIMIT 5").all() as { ms: number; state: string }[]).map((r) => r.ms - proefDuur(lees(r.state).proef)).sort((a, b) => a - b);
  const stand = (n: NodeRow) => (stil.includes(n.id) ? "stil" : !rij.includes(n.id) ? "klaar" : n.id === s.current ? "bezig" : "wacht");
  const v = voortgang(nu)!, volgorde = { klaar: 0, bezig: 1, wacht: 2, stil: 3 };
  return {
    versie: p.version ?? null, ...(p.terug ? { terug: true as const } : {}),
    bezig: Math.max(0, nu - taak.created - proefDuur(s.proef)), meestal: duren.length ? duren[Math.floor(duren.length / 2)] : null,
    klaar: mee.filter((n) => stand(n) === "klaar").length, totaal: mee.length, reserve: mee.filter((n) => n.kind === "data").length > 1, procent: v.procent, nog: v.nog,
    ...(eigenaar ? { nu: v.nu, servers: servers.map((n) => ({ naam: place(n), stand: stand(n) } as const)).sort((a, b) => volgorde[a.stand] - volgorde[b.stand]) } : {}),
  };
}
