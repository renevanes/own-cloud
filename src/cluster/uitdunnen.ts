/**
 * Een bewaarschema uitvoeren (bewaarschema.ts). In een back-up blijft vanzelf alles staan: elke dag een volledige kopie van de database en alle losse
 * wijzigingen ertussen. Kiest de eigenaar bij Back-ups een schema, dan gaat weg wat daar niet in past, en komt wat lang blijft in de soort opslag die daarbij hoort.
 * Foto's, mail en andere bestanden staan hier los van: die gaan nooit weg uit een back-up.
 *
 *  - Is een back-up niet aaneengesloten, dan blijft hij zoals hij is.
 *  - Elke dag hooguit één opslagplaats, en pas als bij de dagelijkse controle alles op elke opslagplaats goed was.
 *  - Een back-up gaat pas uit de gewone map als bij een latere controle zijn kopie in de andere soort opslag er ook echt staat.
 *  - Mag de sleutel van je cloud ergens niets wissen, dan blijft dat zo. Daar kan het alleen met de sleutel van de eigenaar (console/backupsuitdunnen.ts).
 *
 * Hier staat wat er weg mag en hoe; wanneer je cloud het doet staat in uitdunronde.ts. Zonder database, want de console gebruikt dit ook.
 */
import { ketenStand, listChain, type Keten, type SegmentRef } from "./keten.js";
import { MAP, kanRuilen, kies, naamVan, soortNaam, stuk, telWijzigingen, type Schema, type Stuk } from "./bewaarschema.js";
import { InArchief, type ObjectStore, type Slot } from "./stores.js";

/** Zoveel losse wijzigingen hooguit per keer; de rest volgt de dag erna. Een cloud maakt er op een dag nooit meer dan ongeveer 17.000. */
const PER_KEER = 40_000;

export interface Plan { snapshots: Stuk[]; segments: SegmentRef[]; naarLang: Stuk[] }
export const som = (l: { size: number }[]) => l.reduce((n, x) => n + x.size, 0);

/** Alles wat er aan volledige back-ups staat, en hoeveel losse wijzigingen er voor elk liggen. */
export function inhoudVan(keten: Keten, at = Date.now()) {
  const stukken = [...keten.snapshots, ...keten.apart].map(stuk);
  return { stukken, wijzigingen: telWijzigingen(keten.segments, stukken.map((s) => s.seq), ketenStand(keten).gap, at) };
}

/** Wat er volgens dit schema weg kan, en wat er in een andere soort opslag hoort. */
export function uitdunplan(keten: Keten, schema: Schema, o: { nu?: number; ruil?: boolean } = {}): Plan {
  const { stukken, wijzigingen } = inhoudVan(keten), k = kies(stukken, wijzigingen, schema, o);
  return { snapshots: k.weg, segments: keten.segments.filter((s) => s.end <= k.tot), naarLang: k.naarLang };
}

/**
 * Staat alles hier na het toevoegen een tijd op slot (object-lock), dan kan het pas daarna weg. Is de tijd niet op te vragen, dan gaan we uit van de 30 dagen
 * die Eigen Cloud zelf instelt.
 */
export const slotVan = async (store: ObjectStore) => (store.slotDagen ? store.slotDagen().catch(() => 30) : 0);
export const metDagen = (s: Schema, slot: number): Schema => (s.alles && slot >= s.alles ? { ...s, alles: slot + 1 } : s);
export const metSlot = async (store: ObjectStore, s: Schema) => (s.alles ? metDagen(s, await slotVan(store)) : s);

/** Eén of meer back-ups weghalen, met hun oude versies. false = dat mag hier niet. */
export async function haalWeg(store: ObjectStore, keys: string[]): Promise<boolean> {
  for (const map of new Set(keys.map((k) => k.slice(0, k.lastIndexOf("/") + 1)))) {
    const weg = new Set(keys.filter((k) => k.startsWith(map)));
    if (!store.wisVersies) for (const key of weg) await store.delete(key);
    else if (!(await store.wisVersies(map, weg))) return false;
  }
  return true;
}

/** Haalt weg wat er volgens het schema weg kan. "dicht": deze sleutel mag hier niets wissen; dan is er niets veranderd. */
export async function dunUit(store: ObjectStore, schema: Schema, nu = Date.now()): Promise<Plan | "dicht"> {
  if (!schema.alles) return { snapshots: [], segments: [], naarLang: [] };
  const plan = uitdunplan(await listChain(store), await metSlot(store, schema), { nu, ruil: kanRuilen(store.config, schema) }); plan.segments = plan.segments.slice(0, PER_KEER);
  // Eerst de volledige: aan de losse wijzigingen is te zien welke van een afgezette leider zijn.
  for (const lijst of [plan.snapshots, plan.segments]) if (lijst.length && !(await haalWeg(store, lijst.map((x) => x.key)))) return "dicht";
  return plan;
}

/**
 * Een back-up nog eens neerzetten onder een andere naam, soort opslag of slot. Bij de aanbieder zelf als dat kan, anders via deze server. Staat hij nu in het
 * archief, dan zegt de fout dat (InArchief).
 */
export async function zetNeer(van: ObjectStore, key: string, naar: ObjectStore, doel: string, size: number, o: { klasse?: string; slotTot?: Slot } = {}) {
  if (van === naar && van.kopieer && size <= 5 * 1024 ** 3) try { return await van.kopieer(key, doel, o.klasse, o.slotTot); } catch (e) { if (e instanceof InArchief) throw e; }
  const body = await van.get(key); if (!body) throw new Error(`${van.name}: ${key} staat er niet meer`);
  await naar.put(doel, body, size, o.klasse, o.slotTot);
}

/** Wat ouder is een kopie geven in de soort opslag van het schema. De eerste keer kunnen het er veel zijn; dan volgt de rest de dagen erna. */
export async function naarLang(store: ObjectStore, schema: Schema, plan: Pick<Plan, "naarLang">, hooguit = 20): Promise<Stuk[]> {
  const klasse = soortNaam(store.config, schema.lang), klaar: Stuk[] = [];
  if (klasse) for (const s of plan.naarLang.slice(0, hooguit)) { await zetNeer(store, s.key, store, `${MAP.lang}${naamVan(s.key)}.snap`, s.size, { klasse }); klaar.push(s); }
  return klaar;
}
