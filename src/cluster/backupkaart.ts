/**
 * Wat er per opslagplaats aan back-ups van de database staat, onthouden op de leider. De volledige back-ups zijn snel opgevraagd; de losse wijzigingen zijn er
 * na een tijd honderdduizenden, en die telt je cloud bij de dagelijkse controle (backupcontrole.ts) of op de achtergrond.
 */
import { listAlle, listChain, type Keten } from "./backup.js";
import { doetMee, stuk, type Stuk, type Wijzigingen } from "./bewaarschema.js";
import type { ClusterService } from "./service.js";
import { kenmerk, type ObjectStore } from "./stores.js";
import { inhoudVan } from "./uitdunnen.js";

const VERS_MS = 60_000, TEL_MS = 24 * 3600e3;
interface Inhoud { at: number; stukken: Stuk[]; wijzigingen: Wijzigingen | null; tellen?: Promise<unknown> }
const alles = new WeakMap<ClusterService, Map<string, Inhoud>>();
const van = (svc: ClusterService) => { let m = alles.get(svc); if (!m) alles.set(svc, m = new Map()); return m; };

/** De lijst van de dagelijkse controle. */
export function onthoudInhoud(svc: ClusterService, s: ObjectStore, keten: Keten) { const i = { at: Date.now(), ...inhoudVan(keten) }; van(svc).set(kenmerk(s.config), i); return i; }
/** Er kwam een back-up bij of er ging er een weg: de volgende keer opnieuw vragen. */
export const vergeetInhoud = (svc: ClusterService) => { for (const i of van(svc).values()) i.at = 0; };
export const bekend = (svc: ClusterService, s: ObjectStore) => van(svc).get(kenmerk(s.config)) ?? null;

/** Wat er nu staat. Zijn de losse wijzigingen nog niet geteld, dan begint dat hier en is `wijzigingen` zolang leeg. */
export async function inhoud(svc: ClusterService, s: ObjectStore): Promise<Inhoud> {
  const k = kenmerk(s.config), was = van(svc).get(k); let i = was;
  if (!i || Date.now() - i.at > VERS_MS) { i = { at: Date.now(), stukken: (await listAlle(s)).map(stuk), wijzigingen: was?.wijzigingen ?? null, tellen: was?.tellen }; van(svc).set(k, i); }
  if (doetMee(s) && !i.tellen && (!i.wijzigingen || Date.now() - i.wijzigingen.at > TEL_MS)) {
    const tellen = listChain(s).then((keten) => { onthoudInhoud(svc, s, keten); }).catch((e: Error) => console.warn("back-ups tellen:", e.message)).finally(() => { const nu = van(svc).get(k); if (nu?.tellen === tellen) delete nu.tellen; });
    i.tellen = tellen;
  }
  return i;
}
