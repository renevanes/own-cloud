/**
 * Een vraag van iemand over zijn gegevens (artikel 15 tot en met 22): alles opzoeken waar diegene in voorkomt. Je cloud zoekt alleen in wat de eigenaar zelf
 * ook ziet. Wat een collega voor zichzelf bewaart, vraagt de eigenaar daar na.
 */
import { listUsers } from "../users.js";
import { plat, zoekIn, zoeksoorten } from "../zoeken.js";
import type { T } from "./basis.js";
import type { Rij } from "./registers.js";

export interface Plek { soort: string; titel: string; aantal: number; meer: boolean; items: { titel: string; sub: string; datum: number | null; naar: string | null }[] }
const MAX = 200, TOON = 8;
/** Woorden zoals de zoekbalk ze maakt: zonder accenten en hoofdletters. */
const woorden = (s: string) => plat(s).split(/\s+/).filter(Boolean).slice(0, 8);

export async function zoekPersoon(me: number, r: Rij, t: T): Promise<{ plekken: Plek[]; collegas: number }> {
  const naam = String(r.waarden.naam ?? "").trim(), adres = String(r.waarden.adres ?? "").trim(), plekken: Plek[] = [];
  const vragen = [adres, naam].filter((x) => x.length > 2).map(woorden);
  // Eén voor één: samen zou het een kleine server te druk maken.
  for (const { soort, titel } of zoeksoorten()) {
    const alles = new Map<string, Plek["items"][number]>(); let meer = false;
    for (const w of vragen) { const g = await zoekIn(soort, me, w, MAX); meer ||= g.totaal > g.items.length; for (const i of g.items) alles.set(String(i.id), { titel: String(i.titel ?? ""), sub: String(i.sub ?? ""), datum: i.datum ?? null, naar: i.naar ?? null }); }
    if (alles.size) plekken.push({ soort, titel: t(titel), aantal: alles.size, meer, items: [...alles.values()].slice(0, TOON) });
  }
  return { plekken, collegas: listUsers().filter((u) => u.status === "active" && u.id !== me).length };
}
