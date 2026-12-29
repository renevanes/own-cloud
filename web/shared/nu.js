const UUR = 36e5, KWART = 9e5;
/** Zo ver vooruit tellen we af; is het verder weg, dan staat er tot hoe laat je vrij bent. */
export const DICHTBIJ = 75 * 6e4;
/** Een plaats die op de kaart te vinden is: met een komma, een postcode of een straat erin. "Vergaderkamer 2" hoort daar niet bij. */
const ADRES = /,|\b\d{4} ?[A-Z]{2}\b|(straat|weg|laan|plein|kade|gracht|dijk|singel|hof|markt|street|road|avenue|square)\b.*\d/i;

/** Wat er nu telt in je dag: waar je in zit, wat er vandaag nog komt, wat er morgen is, en wat het eerstvolgende is. Rekent alleen; de stukken (web/stukken) maken er een zin, een kaart of een tegel van. */
export function nuVan(d) {
  const van = (e) => d.grens(e)[0], tot = (e) => d.grens(e)[1], eind = new Date(d.begin).setHours(24, 0, 0, 0), morgen = new Date(eind).setHours(24, 0, 0, 0), los = d.week.filter((e) => !e.all_day), komt = los.filter((e) => van(e) > d.nu);
  const bezig = los.filter((e) => van(e) <= d.nu && tot(e) > d.nu).sort((a, b) => tot(a) - tot(b))[0], straks = komt.filter((e) => van(e) < eind), eerst = bezig ?? komt[0];
  return { van, tot, eind, bezig, straks, dan: komt[0], morgen: komt.filter((e) => van(e) >= eind && van(e) < morgen), geweest: los.filter((e) => van(e) < eind && tot(e) <= d.nu).length, /** Waar het nu om gaat, vandaag of later. */ eerst, /** Wat er vandaag na `eerst` nog komt. */ daarna: straks.filter((e) => e !== eerst) };
}

/** De vrije tijd van nu tot zes uur vanavond, in stukken van minstens drie kwartier: [[van, tot], …]. */
export function gaten(d, minstens = 45 * 6e4) {
  const { van, tot, eind } = nuVan(d), uit = []; let vrij = Math.max(Math.ceil(d.nu / KWART) * KWART, new Date(d.begin).setHours(8, 0, 0, 0)); const dicht = new Date(d.begin).setHours(18, 0, 0, 0);
  for (const e of d.week.filter((x) => !x.all_day && tot(x) > d.nu && van(x) < eind)) { if (Math.min(van(e), dicht) - vrij >= minstens) uit.push([vrij, Math.min(van(e), dicht)]); vrij = Math.max(vrij, tot(e)); }
  if (dicht - vrij >= minstens) uit.push([vrij, dicht]); return uit;
}
/** Het adres van een gesprek of een plek op de kaart, of null. */
export function plekVan(e) {
  const plek = e?.location?.trim(); if (!plek) return null; const online = /https:\/\/[^\s"<>]+/.exec(plek)?.[0];
  return online ? { gesprek: true, adres: online } : ADRES.test(plek) ? { gesprek: false, adres: `https://www.openstreetmap.org/search?query=${encodeURIComponent(plek)}` } : null;
}
/** Van hoe laat tot hoe laat een dag in beeld komt, in uren: je eerste tot je laatste afspraak, minstens van 8 tot 18 uur. */
export function reikwijdte(d, dag = d.begin) {
  const uur = (ms) => (ms - dag) / UUR, delen = d.week.filter((e) => !e.all_day).map((e) => ({ e, van: uur(d.grens(e)[0]), tot: uur(d.grens(e)[1]) })).filter((x) => x.van < 24 && x.tot > 0);
  return { delen, van: Math.max(0, Math.min(8, ...delen.map((x) => Math.floor(x.van)))), tot: Math.min(24, Math.max(18, ...delen.map((x) => Math.ceil(x.tot)))) };
}
