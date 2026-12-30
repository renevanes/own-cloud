/**
 * Terug naar een eerder moment: elke opslagplaats krijgt een gat (gat.ts) van dat moment tot nu, en hier staat hoe je dat maakt en tot waar je dan komt.
 */
import { listAlle, pad } from "./keten.js";
import { makeStore, type StoreConfig } from "./stores.js";

const SECONDE = 1000;
/**
 * Dezelfde opslag, vanaf nu zonder wat er na `moment` in kwam. De klok van de opslag zelf telt: die van je telefoon kan minuten verkeerd staan, en dan zou wat de
 * nieuwe cloud er straks in zet wegvallen. Tijden van een opslag zijn vaak in hele seconden, vandaar de afronding.
 */
export async function zonderNa(stores: StoreConfig[], moment: number): Promise<StoreConfig[]> {
  const van = Math.floor(moment / SECONDE) * SECONDE, klokken = await Promise.all(stores.map((s) => Promise.resolve(makeStore(s).klok?.()).catch(() => undefined)));
  const anders = Math.max(0, ...klokken.map((k) => k ?? 0)) || Date.now();
  return stores.map((s, i) => ({ ...s, over: [...(s.over ?? []).filter((g) => g.van < van), { van, tot: Math.floor((klokken[i] ?? anders) / SECONDE) * SECONDE + SECONDE }] }));
}

export interface Bereikbaar { /** De laatste wijziging die er dan nog in staat; null = geen volledige back-up van vóór dat moment. */ tot: number | null; /** De hoogste term in de back-up van toen. */ term: number; /** De oudste volledige back-up die er is. */ oudste: number | null; /** Opslag die geen antwoord gaf. */ stil: string[] }
/** Tot waar kom je met deze opslagplaatsen, met hun gaten? */
export async function totWaar(stores: StoreConfig[]): Promise<Bereikbaar> {
  const uit: Bereikbaar = { tot: null, term: 0, oudste: null, stil: [] };
  await Promise.all(stores.map(async (c) => {
    try {
      const s = makeStore(c), [er, alles] = await Promise.all([listAlle(s), listAlle(makeStore({ ...c, over: undefined }))]), toen = er.sort((a, b) => b.seq - a.seq || b.ts - a.ts);
      for (const x of alles) uit.oudste = Math.min(uit.oudste ?? Infinity, x.ts);
      if (!toen[0]) return;
      // Alleen de tijd van de opslag zelf. De losse wijzigingen beginnen net na de laatste volledige back-up.
      const map = "db/segments/", l = [...(await s.list(toen[0].key)).filter((o) => o.key === toen[0].key), ...await s.list(map, map + pad(toen[0].seq))];
      for (const o of l) { uit.tot = Math.max(uit.tot ?? 0, o.at ?? 0); uit.term = Math.max(uit.term, toen[0].term, Number(/-(\d+)\.seg$/.exec(o.key)?.[1] ?? 0)); }
    } catch { uit.stil.push(c.name); }
  }));
  return uit;
}
