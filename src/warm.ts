// taal: niet vertalen (dit gaat alleen naar het logboek, waar alles Nederlands is)
/**
 * De database warm houden.
 *
 * Wat de cloud het vaakst nodig heeft, staat normaal in het geheugen dat de server over heeft. Na een herstart is dat leeg, en het uitpakken van een
 * nieuwe versie of een volledige back-up duwt het er ook uit. Dan komt elke vraag van de schijf, en duurt wat anders een oogwenk is opeens tellen lang.
 * Daarom leest elke dataserver bij het begin, en daarna elke paar minuten, alle indexen en kleine tabellen een keer door, naast de cloud
 * (leesdraad.ts). Staan ze nog in het geheugen, dan kost dat bijna niets. De tekst van je mail zelf hoort er niet bij: die is te groot.
 *
 * Zolang de eerste ronde loopt is een server koud. Een server die net bijgewerkt is, krijgt de leiding pas als hij warm is (cluster/updates.ts en
 * cluster/terug.ts). Valt de leider echt uit, dan wacht niemand daarop.
 */
import os from "node:os";
import { noteer } from "./centraallog/vang.js";
import { ernaast } from "./leesdraad.js";

const MIN = 60_000, MB = 2 ** 20;
/** Voor de proef te veranderen. Een grotere tabel dan `tabel` doet niet mee; `uiterlijk`: daarna wacht niemand meer op de eerste ronde. */
export const maat = { tabel: 8 * MB, samen: Math.min(256 * MB, os.totalmem() / 10), rust: 3 * MIN, uiterlijk: 10 * MIN, opnieuw: 5000 };
const PAGINA = 4096;

let begin = 0, warm = false;
const groot = new Set<string>();
/** undefined: deze server houdt geen database warm (een getuige). */
export const isWarm = (nu = Date.now()): boolean | undefined => (begin ? warm || nu - begin > maat.uiterlijk : undefined);

/** Eén keer alles langs; geeft hoeveel er gelezen is, in bytes. `dbstat` loopt bladzijde voor bladzijde door een tabel of index en stopt bij het maximum. */
export async function leesDoor(): Promise<number> {
  let over = Math.floor(maat.samen / PAGINA); const vooraf = over;
  for (const { name, type } of await ernaast<{ name: string; type: string }>("SELECT name, type FROM sqlite_schema WHERE rootpage > 0 ORDER BY type = 'table', name", "achtergrond").all()) {
    if (over <= 0) break;
    if (groot.has(name)) continue;
    const max = type === "table" ? Math.min(over, Math.floor(maat.tabel / PAGINA)) : over;
    const n = (await ernaast("SELECT COUNT(*) FROM (SELECT 1 FROM dbstat WHERE name = ? LIMIT ?)", "achtergrond").pluck<number>().get(name, max)) ?? 0;
    if (type === "table" && n >= max) groot.add(name); // de volgende keer niet meer
    over -= n;
  }
  return (vooraf - over) * PAGINA;
}

/** Roep dit aan vlak voordat de cloud begint: vanaf dan weten de andere servers dat deze nog koud is. */
export function houdWarm() {
  if (begin) return;
  begin = Date.now();
  const ronde = async () => {
    const van = Date.now(); let wacht = maat.rust;
    try {
      const gelezen = await leesDoor(), duur = Date.now() - van;
      if (!warm) noteer("info", "techniek", `De database staat klaar in het geheugen: ${Math.round(gelezen / 1e6)} MB in ${Math.max(1, Math.round(duur / 1000))} s`);
      // Moest bijna alles van de schijf komen, dan past het blijkbaar niet of is de schijf druk: dan niet zo vaak.
      warm = true; wacht = Math.max(maat.rust, duur * 10);
    } catch { if (!warm) wacht = maat.opnieuw; /* de database is er nog niet, of wordt net klaargezet */ }
    setTimeout(() => void ronde(), wacht).unref();
  };
  void ronde();
}
