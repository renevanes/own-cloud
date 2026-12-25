import type Database from "better-sqlite3";
import { applyEntries, lastSeqTerm, type Entry } from "./changelog.js";
import { pad, listChain, readSegment } from "./backup.js";
import type { ObjectStore } from "./stores.js";

/**
 * Wat een nieuwe leider doet vóór hij schrijfacties aanneemt: kijken of de opslag iets heeft wat hij mist.
 *
 * Is de reserve er even niet bij, dan bevestigt de leider een wijziging zodra die in één opslag staat (ClusterService.waitDurable).
 * Valt hij daarna weg, dan wordt een server de leider die deze wijziging nooit kreeg. Zonder deze stap nummert die door over de
 * bevestigde wijziging heen en is hij weg, terwijl de gebruiker "opgeslagen" zag.
 *
 * Dezelfde regel als bij herstel (backup.ts): een wijziging telt niet als er een met een hogere term staat op dezelfde of een eerdere plek.
 */

/** Zoveel wijzigingen zitten er hooguit in één segment (uploadSegments); een segment dat eerder begint kan hier niet overheen reiken. */
export const SEGMENT_MAX = 2000;

export type Gemist =
  | { soort: "niets" }
  | { soort: "wijzigingen"; entries: Entry[] }
  /** Niet aan te vullen: onze eigen stand is ingehaald, of de opslag heeft alleen een volledige back-up die verder is. */
  | { soort: "herstel"; reden: string; sleutel: string };

export async function watMist(store: ObjectStore, dbKey: Buffer, mijn: { seq: number; term: number }): Promise<Gemist> {
  const { snapshots, segments } = await listChain(store, pad(Math.max(0, mijn.seq - SEGMENT_MAX)));
  const nodig = segments.filter((s) => s.end > mijn.seq || s.termMax > mijn.term);
  const alle: Entry[] = [];
  for (const s of nodig) alle.push(...await readSegment(store, dbKey, s));
  alle.sort((a, b) => a.seq - b.seq || b.term - a.term);

  const ingehaald = alle.find((e) => e.seq <= mijn.seq && e.term > mijn.term);
  if (ingehaald) return { soort: "herstel", reden: `de opslag heeft een nieuwere wijziging ${ingehaald.seq}`, sleutel: `${ingehaald.seq}-${ingehaald.term}` };

  const entries: Entry[] = [];
  let tot = mijn.seq, term = mijn.term;
  for (const e of alle) {
    if (e.seq <= tot) continue; // al bekend, of een oudere term op dezelfde plek
    if (e.seq > tot + 1) break; // gat
    if (e.term < term) break; // van een afgezette leider
    entries.push(e); tot = e.seq; term = e.term;
  }

  const verder = snapshots.find((s) => (s.seq > tot ? s.term >= term : s.term > term || (s.seq <= mijn.seq && s.term > mijn.term))
    && !segments.some((x) => x.end <= s.seq && x.termMax > s.term));
  if (verder) return { soort: "herstel", reden: `de opslag heeft een nieuwere back-up (wijziging ${verder.seq})`, sleutel: `${verder.seq}-${verder.term}` };
  return entries.length ? { soort: "wijzigingen", entries } : { soort: "niets" };
}

export interface Ingehaald { aantal: number; herstel?: { reden: string; sleutel: string }; /** Opslag die binnen de tijd geen antwoord gaf. */ gemist: string[] }

/**
 * Vult de database aan uit elke opslag. Een opslag die niet antwoordt, proberen we tot `maxMs` opnieuw; daarna gaan we verder met
 * wat er is, want een storing bij een opslag mag de cloud niet stilzetten. `mag`: zijn we nog steeds de leider van deze term?
 */
export async function haalIn(db: Database.Database, stores: ObjectStore[], dbKey: Buffer, o: { maxMs: number; mag: () => boolean; onApplied?: (e: Entry) => void }): Promise<Ingehaald> {
  const einde = Date.now() + o.maxMs;
  let open = [...stores], aantal = 0;
  while (open.length && o.mag()) {
    const over = einde - Date.now();
    if (over <= 0) break;
    const mijn = lastSeqTerm(db);
    const uitslag = await Promise.all(open.map(async (store) => {
      let klok: ReturnType<typeof setTimeout> | undefined;
      try {
        return { store, r: await Promise.race([watMist(store, dbKey, mijn), new Promise<null>((ok) => { klok = setTimeout(() => ok(null), over); })]) };
      } catch (e) {
        console.warn(`Nakijken in ${store.name} lukt nog niet: ${(e as Error).message}`);
        return { store, r: null };
      } finally { clearTimeout(klok); }
    }));
    if (!o.mag()) break;
    const herstel = uitslag.find((u) => u.r?.soort === "herstel")?.r;
    if (herstel?.soort === "herstel") return { aantal, herstel, gemist: [] };
    const nieuw = uitslag.flatMap((u) => (u.r?.soort === "wijzigingen" ? [{ store: u.store, entries: u.r.entries }] : []));
    if (nieuw.length) {
      // De verste stand eerst; daarna kijken we de andere opslag nog eens na tegen wat we dan hebben.
      const verst = nieuw.sort((a, b) => b.entries.at(-1)!.term - a.entries.at(-1)!.term || b.entries.length - a.entries.length)[0];
      if (applyEntries(db, mijn.seq, mijn.term, verst.entries, o.onApplied) < 0) throw new Error("Inhalen: wijzigingen sluiten niet aan");
      aantal += verst.entries.length;
      continue;
    }
    open = uitslag.filter((u) => !u.r).map((u) => u.store);
    if (open.length) await new Promise((r) => setTimeout(r, Math.min(500, Math.max(0, einde - Date.now()))));
  }
  return { aantal, gemist: open.map((s) => s.name) };
}
