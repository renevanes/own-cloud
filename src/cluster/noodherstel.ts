/**
 * Grote bestanden van een te volle schijf halen omdat de database anders niet terug kan komen. Er is dan geen database om iets in op te zoeken, maar de naam van
 * elk bestand is de SHA-256 van zijn inhoud: we halen een kopie op, halen die van het slot en vergelijken hem daarmee. Een goede naam en grootte is nooit genoeg.
 *
 *  1. Eerst bestanden met een goede kopie op twee verschillende plekken, net als wanneer de cloud draait (goedekopie.ts).
 *  2. Staat al je opslag op één plek, dan mag ook wat daar in twee losse opslagplaatsen goed staat: anders komt een cloud met één server nooit meer terug
 *     (keuze van Rene, 31-12-2026). Minstens een van die twee staat dan verspreid over meer gebouwen: in de goedkope klasse van Scaleway staat een kopie in
 *     één gebouw, en twee daarvan kunnen in hetzelfde staan. De eigenaar ziet daarna welke bestanden van die ene plek afhangen (noodstand.ts).
 *
 * Lezen kan geld kosten: een klasse met een prijs om te lezen doet niet mee (betaaldlezen.ts), en verkeer kost hooguit ongeveer € 1 per dag (leesboek.ts).
 * Er gaat niets weg voordat zeker is dat het genoeg oplevert, en niet meer dan nodig is. Laad hier niets wat de database opent.
 */
import { kijkHier, wisHier } from "../ingepakt.js";
import { Transform } from "node:stream";
import { door } from "../stroom.js";
import { leesbaarVoorHerstel } from "./betaaldlezen.js";
import { GeenAntwoord, haalEnVergelijk } from "./bestandproef.js";
import { encryptedSize } from "./crypto.js";
import { staatErNog } from "./goedekopie.js";
import { klasse, laagVan, plekVan, plekkenVan } from "./lagen.js";
import { leesboek, leesprijs, type Leesboek } from "./leesboek.js";
import { leesNood, zetNood } from "./noodstand.js";
import { InArchief, kenmerk, type ObjectStore } from "./stores.js";
import { Elders, lijsten } from "./verdelen.js";
import { verwachteHash, type Verwijzing } from "./verwijzingen.js";

export interface Groot { rel: string; abs: string; size: number; /** Zoveel ruimte komt er vrij. */ vrij: number; op: number }
type Bron = { s: ObjectStore; groep: string; at?: number };

/** Geen antwoord: dan pas na een minuut weer. De server probeert het elke halve minuut opnieuw. */
const stil = new Map<string, number>();
const sleutelVan = (b: Bron, rel: string) => `${kenmerk(b.s.config)}:${rel}:${b.at ?? 0}`;
/** Is deze kopie goed? Wat we al weten kost niets; anders lezen we hem, tot de grens voor vandaag (leesboek.ts). */
async function leest(boek: Leesboek, x: Bron, key: Buffer, b: Groot): Promise<boolean> {
  const wat = sleutelVan(x, b.rel), al = boek.weet(wat), r: Verwijzing = { p: b.rel, size: b.size, hash: null, thumbnail: 0 }, prijs = leesprijs(x.s.config);
  if (al !== undefined) return al;
  if ((stil.get(wat) ?? 0) > Date.now() || !verwachteHash(r) || !boek.mag(prijs, encryptedSize(b.size))) return false;
  let bytes = 0;
  const geteld = { get: async (k: string) => { const s = await x.s.get(k); return s && door(s, new Transform({ transform(c: Buffer, _enc, cb) { bytes += c.length; cb(null, c); } })); } };
  const geenAntwoord = () => { stil.set(wat, Date.now() + 60_000); if (bytes) boek.gelezen(wat, prijs, bytes); return false; };
  try {
    if ((await haalEnVergelijk(geteld, key, r)) === null) return geenAntwoord();
    boek.gelezen(wat, prijs, bytes, true); return true;
  } catch (e) {
    if (e instanceof GeenAntwoord || e instanceof InArchief) return geenAntwoord();
    console.warn(`Een kopie in ${x.s.name} klopt niet. Het bestand blijft op deze server staan.`);
    boek.gelezen(wat, prijs, bytes, false); return false;
  }
}
/** Twee goede kopieën uit verschillende groepen, of null. Kan het er geen twee meer worden, dan halen we ook niets meer op. */
async function tweeGoed(boek: Leesboek, bronnen: Bron[], key: Buffer, b: Groot): Promise<ObjectStore[] | null> {
  const goed = new Map<string, ObjectStore>();
  for (const [i, x] of bronnen.entries()) {
    if (new Set([...goed.keys(), ...bronnen.slice(i).map((y) => y.groep)]).size < 2) return null;
    if (!goed.has(x.groep) && await leest(boek, x, key, b)) goed.set(x.groep, x.s);
    if (goed.size >= 2) return [...goed.values()];
  }
  return null;
}

/** `tekort`: zoveel bytes te weinig. `minstens`: met minder dan dit heeft beginnen geen zin. Geeft terug hoeveel er vrijkwam. */
export async function ruimVoorHerstel(o: { map: string; stores: ObjectStore[]; key: Buffer; bestanden: Groot[]; tekort: number; minstens: number }): Promise<number> {
  const configs = new Map(o.stores.map((s) => [s.name, s.config])), l = leesbaarVoorHerstel(await lijsten({ stores: o.stores }), configs), winkel = (naam: string) => o.stores.find((s) => s.name === naam)!;
  if (l.size < 2) return 0;
  const boek = leesboek(o.map), kies: { b: Groot; waar: ObjectStore[]; een: boolean }[] = []; let som = 0;
  const neem = (b: Groot, waar: ObjectStore[], een: boolean) => { kies.push({ b, waar, een }); som += b.vrij; };
  const inEenGebouw = (s: ObjectStore, b: Groot) => !!klasse(s.config, laagVan(l.get(s.name)?.get(b.rel)?.klasse))?.gebouw;
  const plekken = (b: Groot) => plekkenVan(l, configs, b.rel, encryptedSize(b.size));
  // Een map op de server zelf is geen andere plek: daar hangt alles van dezelfde schijf af.
  const eenPlek = new Set(o.stores.map((s) => plekVan(s.config))).size === 1 && !o.stores.some((s) => s.config.type === "fs");
  // Is het ook met alles erbij te weinig, dan halen we niets op: dat kost dan alleen tijd en verkeer.
  if (o.bestanden.reduce((n, b) => { const p = plekken(b); return n + (new Set(p.map((x) => x.plek)).size >= 2 || (eenPlek && p.length >= 2) ? b.vrij : 0); }, 0) < o.minstens) return 0;
  // Eerst wat al is nagekeken en goed was, dan wat nog niet is gelezen, en als laatste wat eerder niet klopte.
  const rang = (b: Groot) => { const w = plekken(b).map((x) => boek.weet(sleutelVan({ s: winkel(x.naam), groep: "", at: x.at }, b.rel))); return w.includes(false) ? 2 : w.includes(true) ? 0 : 1; };
  const lijst = o.bestanden.map((b) => ({ b, rang: rang(b) })).sort((a, z) => a.rang - z.rang || a.b.op - z.b.op).map((x) => x.b);
  for (const b of lijst) {
    if (som >= o.tekort) break;
    const p = plekken(b); if (new Set(p.map((x) => x.plek)).size < 2) continue;
    const direct = p.filter((x) => x.direct).map((x) => ({ s: winkel(x.naam), groep: x.plek, at: x.at })), waar = await tweeGoed(boek, direct, o.key, b);
    if (waar) { neem(b, waar, false); continue; }
    // Een back-up in het archief is een eigen keuze. Die is niet te lezen, dus dan moet de andere plek goed zijn (zelfde regel als goedekopie.ts).
    const archief = p.find((x) => !x.direct && direct.every((d) => d.groep !== x.plek));
    if (archief) for (const d of direct) if (await leest(boek, d, o.key, b)) { neem(b, [d.s, winkel(archief.naam)], false); break; }
  }
  if (som < o.tekort && eenPlek) for (const b of lijst) {
    if (som >= o.tekort) break;
    if (kies.some((k) => k.b === b)) continue;
    const hier = plekken(b).filter((x) => x.direct).map((x) => ({ s: winkel(x.naam), at: x.at })).sort((a, z) => Number(inEenGebouw(a.s, b)) - Number(inEenGebouw(z.s, b)));
    if (!hier.length || inEenGebouw(hier[0].s, b)) continue;
    const waar = await tweeGoed(boek, hier.map(({ s, at }) => ({ s, at, groep: `${s.config.endpoint}/${s.config.bucket}` })), o.key, b);
    if (waar?.some((s) => !inEenGebouw(s, b))) neem(b, waar, true);
  }
  boek.bewaar();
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
