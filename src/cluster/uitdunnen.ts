/**
 * Oude back-ups uitdunnen. In een back-up blijft vanzelf alles staan: elke dag een volledige kopie van de database en alle losse wijzigingen ertussen.
 * Kiest de eigenaar bij Regels een bewaartijd, dan kun je zo lang naar elk moment terug. Van daarvoor blijft per maand de laatste volledige back-up.
 * Foto's, mail en andere bestanden staan hier los van: die gaan nooit weg uit een back-up.
 *
 *  - Er wordt geteld vanaf de nieuwste back-up. Staat je cloud een jaar uit, dan gaat er dus niets weg.
 *  - Is een back-up niet aaneengesloten, dan blijft hij zoals hij is.
 *  - Elke dag hooguit één opslagplaats, en pas als bij de dagelijkse controle alles op elke opslagplaats goed was.
 *  - Mag de sleutel van je cloud ergens niets wissen, dan blijft dat zo. Daar kan het alleen met de sleutel van de eigenaar (console/backupsuitdunnen.ts).
 *
 * Hier staat wat er weg mag en hoe; wanneer je cloud het doet staat in uitdunronde.ts. Zonder database, want de console gebruikt dit ook.
 */
import { ketenStand, listChain, type Keten, type SegmentRef, type SnapshotRef } from "./backup.js";
import type { ObjectStore } from "./stores.js";

const DAG = 864e5;
/** Waaruit je bij Regels kiest, naast altijd alles bewaren. */
export const BEWAARDAGEN = [92, 183, 365] as const;
/** Zoveel losse wijzigingen hooguit per keer; de rest volgt de dag erna. Een cloud maakt er op een dag nooit meer dan ongeveer 17.000. */
const PER_KEER = 40_000;

export interface Plan { snapshots: SnapshotRef[]; segments: SegmentRef[] }
/** Wat een opslagplaats aan back-ups van de database heeft, en per bewaartijd wat er weg zou gaan. */
export interface Dun { bytes: number; volledig: number; sinds: number; weg: Record<number, { volledig: number; los: number; bytes: number }> }

export const som = (l: { size: number }[]) => l.reduce((n, x) => n + x.size, 0);

/** Volledige back-ups waar je op terug kunt, de oudste eerst. Wat een afgezette leider maakte valt af, net als bij het terughalen (backup.ts). */
function bruikbaar({ snapshots, segments }: Keten): SnapshotRef[] {
  const opEind = [...segments].sort((a, b) => a.end - b.end); let i = 0, term = 0;
  return [...snapshots].sort((a, b) => a.seq - b.seq || a.ts - b.ts).filter((s) => {
    while (i < opEind.length && opEind[i].end <= s.seq) term = Math.max(term, opEind[i++].termMax);
    if (s.term < term) return false;
    term = s.term; return true;
  });
}

/** Wat er weg kan als alles van de laatste `dagen` dagen blijft. */
export function uitdunplan(keten: Keten, dagen: number, nu = Date.now()): Plan {
  const niets: Plan = { snapshots: [], segments: [] }, goed = bruikbaar(keten), nieuwste = goed.at(-1);
  if (!nieuwste || !(dagen >= BEWAARDAGEN[0]) || ketenStand(keten).gap) return niets;
  const grens = Math.min(nu, nieuwste.ts) - dagen * DAG, eerste = goed.findIndex((s) => s.ts >= grens), oud = goed.slice(0, Math.max(0, eerste));
  if (!oud.length) return niets;
  // De laatste van vóór de grens is het begin van alles wat blijft: zonder die kun je niet terug naar de eerste dagen erna.
  const blijft = new Set<SnapshotRef>(goed.slice(eerste)).add(oud.at(-1)!), maand = new Map(oud.map((s) => [new Date(s.ts).toISOString().slice(0, 7), s]));
  for (const s of maand.values()) blijft.add(s);
  return { snapshots: keten.snapshots.filter((s) => s.ts < grens && !blijft.has(s)), segments: keten.segments.filter((s) => s.end <= oud.at(-1)!.seq) };
}

export function dun(keten: Keten, nu = Date.now()): Dun {
  const weg = Object.fromEntries(BEWAARDAGEN.map((d) => { const p = uitdunplan(keten, d, nu); return [d, { volledig: p.snapshots.length, los: p.segments.length, bytes: som(p.snapshots) + som(p.segments) }]; }));
  return { bytes: som(keten.snapshots) + som(keten.segments), volledig: keten.snapshots.length, sinds: keten.snapshots.reduce((n, s) => Math.min(n, s.ts), Infinity), weg };
}

/** Haalt weg wat er volgens het plan weg kan. "dicht": deze sleutel mag hier niets wissen; dan is er niets veranderd. */
export async function dunUit(store: ObjectStore, dagen: number, nu = Date.now()): Promise<Plan | "dicht"> {
  const plan = uitdunplan(await listChain(store), dagen, nu); plan.segments = plan.segments.slice(0, PER_KEER);
  // Eerst de volledige: aan de losse wijzigingen is te zien welke van een afgezette leider zijn.
  for (const [map, lijst] of [["db/snapshots/", plan.snapshots], ["db/segments/", plan.segments]] as const) {
    if (!lijst.length) continue;
    const weg = new Set(lijst.map((x) => x.key));
    if (!store.wisVersies) for (const key of weg) await store.delete(key);
    else if (!(await store.wisVersies(map, weg))) return "dicht";
  }
  return plan;
}
