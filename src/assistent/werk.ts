/**
 * Wat de assistent over je werk te lezen krijgt: wie er nog moet betalen, je uren, een klant, je omzet en de btw. Een klein model rekent
 * slecht, dus alle totalen staan al uitgerekend in de regel. Alleen lezen, en alleen je eigen klanten.
 */
import { hier, perZaak } from "../omgevingen/zaken.js";
import { ZELF_UREN } from "../werk/samen.js";
import { db } from "../db.js";
import { openFacturen } from "../facturen/index.js";
import { btwOverzicht } from "../geld/btw.js";
import { huidigKwartaal } from "../geld/index.js";
import { jaarOverzicht } from "../geld/jaar.js";
import { alleKlanten, laatsteContact } from "../werk/klanten.js";
import { OPEN_UREN } from "../werk/basis.js";
import { plat } from "../zoeken.js";

export interface WerkRegel { id: string; titel: string; tekst: string; gewicht: number; naar: string }
interface Hulp { zeg: (s: string) => string; dag: (d: string) => string; vandaag: string; maandag: string; /** De dagen waar de vraag over gaat: eerste en laatste. */ vak: [string, string] | null; nu: number }

const euro = (c: number) => `€ ${(Math.abs(c) / 100).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`, uur = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
const erbij = (dag: string, n: number) => new Date(Date.parse(`${dag}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/** `v` is de vraag in kleine letters zonder accenten; `woorden` zijn de woorden die ergens over gaan. */
export async function werkRegels(me: number, v: string, woorden: string[], h: Hulp): Promise<WerkRegel[]> {
  const { zeg, dag } = h, uit: WerkRegel[] = [], heeft = (r: RegExp) => r.test(v), erin = (id: string, titel: string, tekst: string, gewicht: number, naar: string) => uit.push({ id, titel, tekst, gewicht, naar });
  const klanten = alleKlanten(me), delen = (s: string) => plat(s).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !/^(?:b\.?v|bv|nv|vof|het|van|der|den|and|the)$/.test(w));
  // Een klant telt mee als een woord uit zijn naam in de vraag staat; staan er meer woorden, dan wint de naam die het best past.
  const raak = klanten.map((k) => { const d = delen(k.naam); return { k, n: d.filter((w) => woorden.includes(w) || new RegExp(`(?<![\\p{L}\\p{N}])${w}(?![\\p{L}\\p{N}])`, "u").test(v)).length / Math.max(1, d.length) }; }).filter((x) => x.n > 0).sort((a, b) => b.n - a.n), gekozen = raak.filter((x) => x.n >= raak[0].n - 0.01).slice(0, 3).map((x) => x.k);

  const overKopen = heeft(/\b(moet ik|moeten we|ik nog|zelf)\b.*\bbetalen\b|\b(te betalen|leverancier\w*|inkoop|abonnement\w*)\b/), overGeld = heeft(/\b(factu\w*|betaal\w*|betalen|openstaand\w*|schuldig|debiteur\w*|te goed|tegoed|ontvangen|herinner\w*)\b/), overUren = heeft(/\b(uur|uren|gewerkt|stopwatch|declarabel\w*|urencriterium)\b/), overJaar = heeft(/\b(omzet|winst|verdien\w*|kosten|resultaat|beste klant)\b/), overBtw = heeft(/\b(btw|aangifte|belasting\w*)\b/), overOfferte = heeft(/\boffertes?\b/), overKlant = heeft(/\b(klant\w*)\b/);

  if (overGeld && !(overKopen && !heeft(/\bmij\b/))) {
    const alle = openFacturen(me).filter((f) => !gekozen.length || gekozen.some((k) => k.naam === f.naam)), laat = alle.filter((f) => f.vervalt < h.vandaag), som = (l: typeof alle) => l.reduce((n, f) => n + f.open, 0), wie = gekozen.length ? ` (${gekozen.map((k) => k.naam).join(", ")})` : "";
    erin("open", zeg("Nog te ontvangen"), alle.length ? `${zeg("Klanten moeten je nog betalen")}${wie}: ${zeg("samen")} ${euro(som(alle))}, ${alle.length} ${zeg(alle.length === 1 ? "factuur" : "facturen")}${laat.length ? `, ${zeg("waarvan te laat")} ${euro(som(laat))} (${laat.length})` : ""}` : `${zeg("Er staan geen facturen van klanten open")}${wie}`, 7, "#werk/facturen");
    alle.slice(0, 10).forEach((f, i) => erin(`factuur:${f.id}`, `${f.naam} ${f.nummer}`, `${f.naam}, ${zeg("factuur")} ${f.nummer}: ${zeg("nog")} ${euro(f.open)}, ${zeg(f.vervalt < h.vandaag ? "te laat, moest betaald zijn op" : "uiterlijk te betalen op")} ${dag(f.vervalt)}`, 6.5 - i / 10, `#werk/factuur/${f.id}`));
  }
  if (overKopen) {
    const l = db.prepare(`SELECT id, leverancier, nummer, vervalt, incl FROM inkoop WHERE user_id = ? AND status = 'goed' AND betaald IS NULL AND betalen = 'zelf' AND valuta = 'EUR' AND incl > 0${hier(me, "inkoop", "inkoop.id")} ORDER BY vervalt IS NULL, vervalt LIMIT 200`).all(me) as { id: string; leverancier: string; nummer: string; vervalt: string | null; incl: number }[];
    erin("inkoop", zeg("Te betalen"), l.length ? `${zeg("Jij moet leveranciers nog betalen")}: ${zeg("samen")} ${euro(l.reduce((n, f) => n + f.incl, 0))}, ${l.length} ${zeg(l.length === 1 ? "factuur" : "facturen")}` : zeg("Er staan geen facturen van leveranciers open"), 6, "#werk/betalen");
    l.slice(0, 8).forEach((f, i) => erin(`inkoop:${f.id}`, f.leverancier, `${f.leverancier}, ${zeg("factuur")} ${f.nummer || "?"}: ${euro(f.incl)}${f.vervalt ? `, ${zeg(f.vervalt < h.vandaag ? "te laat, moest betaald zijn op" : "uiterlijk te betalen op")} ${dag(f.vervalt)}` : ""}`, 5.8 - i / 10, `#werk/inkoop/${f.id}`));
  }
  if (overUren || overKlant && gekozen.length) {
    const bijUur = hier(me, "uur", "uren.id", "uren.klant_id");
    const per = (van: string, tot: string, k?: string) => db.prepare(`SELECT COALESCE(SUM(minuten),0) FROM uren WHERE user_id = ? AND dag BETWEEN ? AND ?${k ? " AND klant_id = ?" : ` AND ${ZELF_UREN}${bijUur}`}`).pluck().get(me, van, tot, ...(k ? [k] : [])) as number;
    const week = [h.maandag, erbij(h.maandag, 6)], maand = [`${h.vandaag.slice(0, 7)}-01`, `${h.vandaag.slice(0, 7)}-31`], jaar = [`${h.vandaag.slice(0, 4)}-01-01`, `${h.vandaag.slice(0, 4)}-12-31`];
    for (const k of gekozen.length ? gekozen : [undefined]) {
      const open = db.prepare(`SELECT COALESCE(SUM(minuten),0) FROM uren WHERE user_id = ? AND klant_id IS NOT NULL AND ${OPEN_UREN}${k ? " AND klant_id = ?" : bijUur}`).pluck().get(me, ...(k ? [k.id] : [])) as number, stuk = (naam: string, [a, b]: string[]) => `${zeg(naam)} ${uur(per(a, b, k?.id))}`;
      erin(`uren:${k?.id ?? ""}`, k ? k.naam : zeg("Uren"), `${zeg("Geschreven uren")}${k ? ` ${zeg("voor")} ${k.naam}` : ""}: ${[...(h.vak && h.vak[0] <= h.vandaag ? [`${dag(h.vak[0])}${h.vak[1] > h.vak[0] ? ` ${zeg("tot en met")} ${dag(h.vak[1])}` : ""} ${uur(per(h.vak[0], h.vak[1], k?.id))}`] : []), stuk("deze week", week), stuk("deze maand", maand), stuk("dit jaar", jaar)].join(", ")}. ${zeg("Nog op een factuur te zetten")}: ${uur(open)}`, 6, k ? `#werk/klant/${k.id}` : "#werk/uren");
    }
    const klok = db.prepare("SELECT u.begin, k.naam FROM uren_klok u LEFT JOIN klanten k ON k.id = u.klant_id WHERE u.user_id = ?").get(me) as { begin: number; naam: string | null } | undefined;
    if (klok && overUren) erin("klok", zeg("Stopwatch"), `${zeg("De stopwatch loopt nu")}: ${uur(Math.max(0, Math.round((h.nu - klok.begin) / 6e4)))}${klok.naam ? `, ${klok.naam}` : ""}`, 5, "#werk/overzicht");
  }
  // Elk bedrijf apart: omzet en btw van twee bedrijven tellen we nooit bij elkaar op.
  const per = (id: string, z?: { id: number }) => (z ? `${id}:${z.id}` : id), van = (z?: { naam: string }) => (z ? `${z.naam}. ` : "");
  if (overJaar) perZaak(me, (z) => {
    const jaar = Number(/\b(20\d\d)\b/.exec(v)?.[1] ?? h.vandaag.slice(0, 4)) - (/\bvorig jaar|last year\b/.test(v) ? 1 : 0), j = jaarOverzicht(me, jaar, h.vandaag);
    erin(per("jaar", z), `${zeg("Je jaar")} ${jaar}`, `${van(z)}${zeg("Cijfers over")} ${jaar}, ${zeg("zonder btw")}: ${zeg("omzet")} ${j.omzet < 0 ? "-" : ""}${euro(j.omzet)}, ${zeg("kosten")} ${euro(j.kosten)}, ${zeg("over")} ${j.winst < 0 ? "-" : ""}${euro(j.winst)}`, 6, "#werk/jaar");
    j.klanten.filter((k) => k.omzet > 0).slice(0, 5).forEach((k, i) => erin(`omzet:${k.id}`, k.naam, `${zeg("Omzet")} ${jaar} ${k.naam}: ${euro(k.omzet)}`, 5.5 - i / 10, `#werk/klant/${k.id}`));
  });
  if (overBtw) perZaak(me, (z) => {
    const q = huidigKwartaal(me, h.vandaag), b = btwOverzicht(me, q.jaar, q.kwartaal);
    erin(per("btw", z), zeg("Btw"), van(z) + (b.kor ? zeg("Je doet mee aan de kleineondernemersregeling, dus je geeft geen btw aan") : `${zeg("Btw over kwartaal")} ${q.kwartaal} ${q.jaar} ${zeg("tot nu toe")}: ${zeg(b.saldo < 0 ? "je krijgt terug" : "je moet betalen")} € ${Math.abs(b.saldo)}. ${b.gedaan ? zeg("De aangifte is gedaan") : `${zeg("Aangifte en betaling uiterlijk op")} ${dag(b.voor)}`}`), 6, "#werk/btw");
  });
  if (overOfferte) {
    const l = db.prepare(`SELECT o.id, o.nummer, o.incl, o.geldig_tot, k.naam FROM offertes o JOIN klanten k ON k.id = o.klant_id WHERE o.user_id = ? AND o.status = 'open'${hier(me, "maker", "o.maker")} ORDER BY o.geldig_tot LIMIT 8`).all(me) as { id: string; nummer: string; incl: number; geldig_tot: string; naam: string }[];
    if (!l.length) erin("offertes", zeg("Offertes"), zeg("Er staan geen offertes open"), 6, "#werk/offertes");
    l.forEach((o, i) => erin(`offerte:${o.id}`, `${o.naam} ${o.nummer}`, `${zeg("Offerte")} ${o.nummer}, ${o.naam}: ${euro(o.incl)}, ${zeg("wacht op antwoord, geldig tot en met")} ${dag(o.geldig_tot)}`, 6 - i / 10, `#werk/offerte/${o.id}`));
  }
  if (gekozen.length) {
    const contact = await laatsteContact(me, gekozen, h.nu);
    for (const k of gekozen) erin(`klant:${k.id}`, k.naam, [`${zeg("Klant")} ${k.naam}`, k.telefoon && `${zeg("telefoon")} ${k.telefoon}`, k.plaats, contact.has(k.id) ? `${zeg("laatste contact")} ${dag(new Date(contact.get(k.id)!).toISOString().slice(0, 10))}` : zeg("nog geen contact")].filter(Boolean).join(", "), 3.5, `#werk/klant/${k.id}`);
  }
  return uit;
}
