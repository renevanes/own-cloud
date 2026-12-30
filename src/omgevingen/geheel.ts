/**
 * Iets in zijn geheel naar een andere omgeving: een heel postvak, een agenda, een takenlijst of een adresboek. Er verandert maar één plek, die
 * van het postvak of de agenda zelf. Dus het is meteen klaar, hoeveel mail er ook in zit, en wat er later bij komt hoort er vanzelf ook.
 *
 * Een mailgesprek kan apart ergens anders staan (gesprek.ts). Verhuist zijn postvak, dan blijft het staan waar jij het zette, tenzij je `mee`
 * kiest. Wat al stond waar het postvak nu komt, hoeven we niet meer apart te onthouden. Dat opruimen gaat in stukken (breng.ts) en kan terug.
 */
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { db } from "../db.js";
import { mijnPostvakken } from "../postvakken/toegang.js";
import { DINGEN } from "./dingen.js";
import { gesprek, zetGesprek } from "./gesprek.js";
import { plekVan, zetPlek, type Omgeving } from "./index.js";
import { naarPlek, plekNu, plekTerug, type Stap } from "./leg.js";

/** Mappen en albums gaan al in hun geheel (kiezen.ts), want daarvan staat er een in de lijst met losse dingen. */
export const HEEL = ["postvak", "agenda", "takenlijst", "adresboek", "wiki", "elders", "groep"] as const;
export type Heel = (typeof HEEL)[number];
export const isHeel = (soort: string): soort is Heel => (HEEL as readonly string[]).includes(soort);

const HEEL_FEATURE = "omgevingen-heel-v1";
FEATURES.push(HEEL_FEATURE);
/** Een oudere server kan dit niet terugzetten. */
export const heelDicht = () => (runtime.featureMissing(HEEL_FEATURE) ? "Je servers worden nog bijgewerkt. Een heel postvak verplaatsen kan zodra alle dataservers de nieuwste versie draaien." : null);

const thuis = (me: number, postvak: number) => plekVan(me, "postvak", postvak, postvak)?.id;
/** Je postvakken die in deze omgeving horen. */
export const vakkenIn = (me: number, omgeving: number) => mijnPostvakken(me).filter((p) => thuis(me, p) === omgeving);
/** Hoe het heet, of null als het niet van jou is of niet met je gedeeld wordt. */
export const heelNaam = (me: number, soort: Heel, id: number | string) => DINGEN[soort].lijst(me).find((d) => String(d.id) === String(id))?.naam ?? null;
export function brengHeel(me: number, soort: Heel, id: number | string, naar: number): Stap[] | null {
  const ding = DINGEN[soort].lijst(me).find((d) => String(d.id) === String(id)); return ding ? naarPlek(me, soort, ding.id, naar, ding.eigenaar) : null;
}

/** De gesprekken waar deze berichten in zitten, zoals ze in `omgeving_plek` heten. */
export const gesprekkenVan = (berichten: (number | string)[]) => new Set((db.prepare("SELECT DISTINCT user_id, thread_key FROM messages WHERE id IN (SELECT value FROM json_each(?))").all(JSON.stringify(berichten)) as { user_id: number; thread_key: string | null }[]).map((m) => gesprek(m.user_id, m.thread_key)));
const vakVan = (ding: number | string) => Number(String(ding).split(":", 1)[0]);
/** Deze gesprekken blijven hier als hun postvak zo meteen verhuist. */
export const houd = (me: number, dingen: string[], hier: number): Stap[] => dingen.map((ding) => { const was = plekNu(me, "gesprek", ding); zetPlek(me, "gesprek", ding, hier); return [ding, was, hier, hier]; });

const STUK = 250;
interface Rij { ding: string; plek: number }
/** Alle gesprekken van een postvak met een eigen plek, in stukken op volgorde. De punt-komma komt in ASCII meteen na de dubbele punt. */
export function* apart(me: number, postvak: number): Generator<Rij[]> {
  const lees = db.prepare("SELECT ding, omgeving_id AS plek FROM omgeving_plek WHERE user_id = ? AND soort = 'gesprek' AND ding >= ? AND ding < ? ORDER BY ding LIMIT ?");
  for (let vanaf = `${Number(postvak)}:`; ;) {
    const stuk = lees.all(me, vanaf, `${Number(postvak)};`, STUK) as Rij[]; if (!stuk.length) return;
    yield stuk; if (stuk.length < STUK) return; vanaf = `${stuk.at(-1)!.ding}\u0000`; // het eerste wat daarna kan komen
  }
}
/** Het postvak hoort nu in `naar`: gesprekken die daar al stonden, of die bij `van` hoorden, hebben geen eigen plek meer nodig. `blijft` = wat achterblijft. */
export function ruimApart(me: number, rijen: Rij[], naar: number, van: number | undefined, mee: boolean, blijft: Set<string>): Stap[] {
  const weg = rijen.filter((r) => !blijft.has(r.ding) && (mee || r.plek === naar || r.plek === van)); if (!weg.length) return [];
  db.prepare("DELETE FROM omgeving_plek WHERE user_id = ? AND soort = 'gesprek' AND ding IN (SELECT value FROM json_each(?))").run(me, JSON.stringify(weg.map((r) => r.ding)));
  return weg.map((r) => [r.ding, r.plek, 0, naar]);
}
/** Gesprekken die hier staan terwijl hun postvak ergens anders hoort. */
export const brengApart = (me: number, rijen: Rij[], van: number, naar: Omgeving, blijft: Set<string>): Stap[] => rijen.filter((r) => r.plek === van && !blijft.has(r.ding)).map((r) => {
  const vak = vakVan(r.ding); zetGesprek(me, vak, r.ding.slice(String(vak).length + 1), naar.id); return [r.ding, van, plekNu(me, "gesprek", r.ding)];
});
/** Hoeveel gesprekken je zelf ergens apart zette, per omgeving. */
export function telApart(me: number, postvakken: number[]): Record<number, number> {
  const uit: Record<number, number> = {}, lees = db.prepare("SELECT omgeving_id AS plek, COUNT(*) AS n FROM omgeving_plek WHERE user_id = ? AND soort = 'gesprek' AND ding >= ? AND ding < ? GROUP BY omgeving_id");
  for (const p of postvakken) for (const r of lees.all(me, `${Number(p)}:`, `${Number(p)};`) as { plek: number; n: number }[]) if (r.plek !== thuis(me, p)) uit[r.plek] = (uit[r.plek] ?? 0) + r.n;
  return uit;
}

/** Terugzetten. Bij een gesprek staat erbij waar zijn postvak dan hoort te zijn: zette iemand dat intussen weer ergens anders neer, dan blijft ook het gesprek zo. */
export const heelTerug = (me: number, soort: Heel | "gesprek", s: Stap) => (soort !== "gesprek" || thuis(me, vakVan(s[0])) === s[3]) && plekTerug(me, soort, s);
