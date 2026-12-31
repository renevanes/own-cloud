/**
 * Grote bestanden van een te volle schijf halen omdat de database anders niet terug kan komen. Er is dan geen database om iets in op te zoeken, maar de naam van
 * elk bestand is de SHA-256 van zijn inhoud: we halen een kopie op, halen die van het slot en vergelijken hem daarmee. Een goede naam en grootte is nooit genoeg.
 *
 *  1. Eerst bestanden met een goede kopie op twee verschillende plekken, net als wanneer de cloud draait (goedekopie.ts).
 *  2. Staat al je opslag op één plek, dan mag ook wat daar in twee losse opslagplaatsen goed staat: anders komt een cloud met één server nooit meer terug
 *     (keuze van Rene, 31-12-2026). Minstens een van die twee staat dan verspreid over meer gebouwen: in de goedkope klasse van Scaleway staat een kopie in
 *     één gebouw, en twee daarvan kunnen in hetzelfde staan. De eigenaar ziet daarna welke bestanden van die ene plek afhangen (noodstand.ts).
 *
 * Er gaat niets weg voordat zeker is dat het genoeg oplevert, en niet meer dan nodig is. Laad hier niets wat de database opent.
 */
import { kijkHier, wisHier } from "../ingepakt.js";
import { zonderBetaald } from "./betaaldlezen.js";
import { GeenAntwoord, haalEnVergelijk } from "./bestandproef.js";
import { encryptedSize } from "./crypto.js";
import { staatErNog } from "./goedekopie.js";
import { klasse, laagVan, plekVan, plekkenVan } from "./lagen.js";
import { leesNood, zetNood } from "./noodstand.js";
import { InArchief, kenmerk, type ObjectStore } from "./stores.js";
import { Elders, lijsten } from "./verdelen.js";
import { verwachteHash, type Verwijzing } from "./verwijzingen.js";

export interface Groot { rel: string; abs: string; size: number; /** Zoveel ruimte komt er vrij. */ vrij: number; op: number }
type Bron = { s: ObjectStore; groep: string };

/** Wat al gelezen is. De server probeert het elke halve minuut opnieuw: zonder dit haalt hij steeds alles op, en dat kan geld kosten. */
const gelezen = new Map<string, { goed: boolean; tot: number }>();
async function leest(s: ObjectStore, key: Buffer, b: Groot): Promise<boolean> {
  const wat = `${kenmerk(s.config)}:${b.rel}`, al = gelezen.get(wat), r: Verwijzing = { p: b.rel, size: b.size, hash: null, thumbnail: 0 };
  if (al && al.tot > Date.now()) return al.goed;
  if (!verwachteHash(r)) return false;
  const onthoud = (goed: boolean, ms: number) => { gelezen.set(wat, { goed, tot: Date.now() + ms }); return goed; };
  try { return (await haalEnVergelijk(s, key, r)) !== null ? onthoud(true, 24 * 3600e3) : onthoud(false, 60_000); } catch (e) {
    if (e instanceof GeenAntwoord || e instanceof InArchief) return onthoud(false, 60_000);
    console.warn(`Een kopie in ${s.name} klopt niet. Het bestand blijft op deze server staan.`);
    return onthoud(false, 24 * 3600e3);
  }
}
/** Twee goede kopieën uit verschillende groepen, of null. Kan het er geen twee meer worden, dan halen we ook niets meer op. */
async function tweeGoed(bronnen: Bron[], key: Buffer, b: Groot): Promise<ObjectStore[] | null> {
  const goed = new Map<string, ObjectStore>();
  for (const [i, x] of bronnen.entries()) {
    if (new Set([...goed.keys(), ...bronnen.slice(i).map((y) => y.groep)]).size < 2) return null;
    if (!goed.has(x.groep) && await leest(x.s, key, b)) goed.set(x.groep, x.s);
    if (goed.size >= 2) return [...goed.values()];
  }
  return null;
}

/** `tekort`: zoveel bytes te weinig. `minstens`: met minder dan dit heeft beginnen geen zin. Geeft terug hoeveel er vrijkwam. */
export async function ruimVoorHerstel(o: { map: string; stores: ObjectStore[]; key: Buffer; bestanden: Groot[]; tekort: number; minstens: number }): Promise<number> {
  const configs = new Map(o.stores.map((s) => [s.name, s.config])), l = zonderBetaald(await lijsten({ stores: o.stores }), configs), winkel = (naam: string) => o.stores.find((s) => s.name === naam)!;
  if (l.size < 2) return 0;
  const lijst = [...o.bestanden].sort((a, z) => a.op - z.op), kies: { b: Groot; waar: ObjectStore[]; een: boolean }[] = []; let som = 0;
  const neem = (b: Groot, waar: ObjectStore[], een: boolean) => { kies.push({ b, waar, een }); som += b.vrij; };
  const inEenGebouw = (s: ObjectStore, b: Groot) => !!klasse(s.config, laagVan(l.get(s.name)?.get(b.rel)?.klasse))?.gebouw;
  const plekken = (b: Groot) => plekkenVan(l, configs, b.rel, encryptedSize(b.size));
  // Een map op de server zelf is geen andere plek: daar hangt alles van dezelfde schijf af.
  const eenPlek = new Set(o.stores.map((s) => plekVan(s.config))).size === 1 && !o.stores.some((s) => s.config.type === "fs");
  // Is het ook met alles erbij te weinig, dan halen we niets op: dat kost dan alleen tijd en verkeer.
  if (lijst.reduce((n, b) => { const p = plekken(b); return n + (new Set(p.map((x) => x.plek)).size >= 2 || (eenPlek && p.length >= 2) ? b.vrij : 0); }, 0) < o.minstens) return 0;
  for (const b of lijst) {
    if (som >= o.tekort) break;
    const p = plekken(b); if (new Set(p.map((x) => x.plek)).size < 2) continue;
    const direct = p.filter((x) => x.direct).map((x) => ({ s: winkel(x.naam), groep: x.plek })), waar = await tweeGoed(direct, o.key, b);
    if (waar) { neem(b, waar, false); continue; }
    // Een back-up in het archief is een eigen keuze. Die is niet te lezen, dus dan moet de andere plek goed zijn (zelfde regel als goedekopie.ts).
    const archief = p.find((x) => !x.direct && direct.every((d) => d.groep !== x.plek));
    if (archief) for (const d of direct) if (await leest(d.s, o.key, b)) { neem(b, [d.s, winkel(archief.naam)], false); break; }
  }
  if (som < o.tekort && eenPlek) for (const b of lijst) {
    if (som >= o.tekort) break;
    if (kies.some((k) => k.b === b)) continue;
    const hier = plekken(b).filter((x) => x.direct).map((x) => winkel(x.naam)).sort((a, z) => Number(inEenGebouw(a, b)) - Number(inEenGebouw(z, b)));
    if (!hier.length || inEenGebouw(hier[0], b)) continue;
    const waar = await tweeGoed(hier.map((s) => ({ s, groep: `${s.config.endpoint}/${s.config.bucket}` })), o.key, b);
    if (waar?.some((s) => !inEenGebouw(s, b))) neem(b, waar, true);
  }
  if (!kies.length || som < o.minstens) return 0;

  const stand = leesNood(o.map), klaar: Groot[] = [], een: string[] = [];
  const schrijf = (af: boolean) => zetNood(o.map, { ...stand, gezegd: false, een: [...new Set([...stand.een, ...een])], herstel: { at: Date.now(), aantal: klaar.length, bytes: klaar.reduce((n, b) => n + b.vrij, 0), genoeg: af, een: een.length } });
  try {
    for (const { b, waar, een: alleen } of kies) {
      if (!(await staatErNog(waar, b.rel)) || kijkHier(b.abs)?.size !== b.size) continue;
      if (alleen) een.push(b.rel);
      klaar.push(b); schrijf(false); // eerst opschrijven, dan pas weg
      wisHier(b.abs);
    }
  } finally {
    if (klaar.length) { new Elders(o.map).bewaar(klaar.map((b) => b.rel)); schrijf(klaar.reduce((n, b) => n + b.vrij, 0) >= o.minstens); }
  }
  if (klaar.length) console.log(`🧹 ${klaar.length} grote bestanden staan nu alleen nog in de opslag${een.length ? `, waarvan ${een.length} op één plek` : ""}: anders pasten de gegevens niet op de schijf`);
  return klaar.reduce((n, b) => n + b.vrij, 0);
}
