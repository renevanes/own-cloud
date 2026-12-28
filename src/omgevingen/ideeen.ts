/**
 * Wat waarschijnlijk in een andere omgeving hoort: mail van en aan mensen en bedrijven die je daar kent. Dat weten we van je klanten, van de
 * contacten in de adresboeken die daar horen, en van wat je eerder zelf verplaatste. Het is alleen een voorstel: er verhuist niets vanzelf.
 */
import { contactAccessSql } from "../contacten/boeken.js";
import { detailsVan } from "../contacten/kaart.js";
import { db, getSetting, setSetting } from "../db.js";
import { onderdeelAan } from "../gebruik/index.js";
import { GEDEELD } from "../inkoop/herkennen.js";
import { adressenVan, alleKlanten, mailDruk, VOOR_IEDEREEN } from "../werk/klanten.js";
import { omgevingen, plekVan } from "./index.js";
import { telLos } from "./kiezen.js";
import { zakenPer } from "./zaken.js";

export interface Idee { zoek: string; naam: string; van: number; naar: number; aantal: number }
const HOOGUIT = 5, KIJK = 12, sleutel = (me: number) => `omgeving-niet:${me}`, even = () => new Promise<void>((r) => setImmediate(r));
const niet = (me: number): string[] => { try { return JSON.parse(getSetting(sleutel(me)) ?? "[]") as string[]; } catch { return []; } };
/** Dit voorstel niet meer laten zien. */
export const laatMaar = (me: number, zoek: string, naar: number) => setSetting(sleutel(me), JSON.stringify([...new Set([...niet(me), `${zoek.toLowerCase()} ${naar}`])].slice(-1000)));

type Bekend = Map<string, { naar: number; naam: string } | null>;
/** Per adres of @bedrijf.nl in welke omgeving je het kent. null = in meer dan één, dan zeggen we niets. */
function bekend(me: number): Bekend {
  const alle = omgevingen(me), uit: Bekend = new Map();
  const zet = (wie: string, naar: number, naam: string) => { const er = uit.get(wie); uit.set(wie, er === undefined ? { naar, naam } : er?.naar === naar ? er : null); };
  const breed = (adres: string) => { const d = adres.slice(adres.lastIndexOf("@") + 1); return d && !VOOR_IEDEREEN.has(d) && !GEDEELD.has(d) ? `@${d}` : null; };
  const zaak = zakenPer(me, "klant"), bedrijf = alle.find((x) => x.soort === "bedrijf")?.id;
  if (onderdeelAan("werk", me)) for (const k of alleKlanten(me, true)) { const o = zaak(k.id)?.id ?? bedrijf; if (o) for (const a of adressenVan(k)) zet(a, o, k.naam); }
  const plek = new Map<number, ReturnType<typeof plekVan>>();
  for (const c of db.prepare(`SELECT c.name, c.email, c.vcard, c.user_id AS van, COALESCE(b.boek_id, 0) AS boek FROM contacts c LEFT JOIN contact_boek b ON b.contact_id = c.id WHERE ${contactAccessSql("c")} AND (c.email LIKE '%@%' OR b.boek_id IS NOT NULL) LIMIT 20000`).iterate(me, me) as Iterable<{ name: string; email: string | null; vcard: string; van: number; boek: number }>) {
    if (!plek.has(c.boek)) plek.set(c.boek, plekVan(me, "adresboek", c.boek, c.van)); const o = plek.get(c.boek); if (!o) continue;
    for (const a of o.soort === "prive" ? [c.email ?? ""] : detailsVan(c.vcard).emails.map((e) => e.waarde)) {
      const adres = a.trim().toLowerCase(); if (!adres.includes("@")) continue; zet(adres, o.id, c.name);
      if (o.soort !== "prive") { const d = breed(adres); if (d) zet(d, o.id, d.slice(1)); }
    }
  }
  // Wat je eerder zelf verplaatste: de afzender hoort er dan waarschijnlijk ook.
  for (const r of db.prepare(`SELECT p.omgeving_id AS naar, (SELECT lower(m.from_addr) FROM messages m WHERE m.user_id = CAST(p.ding AS INTEGER) AND m.thread_key = substr(p.ding, instr(p.ding, ':') + 1) AND m.folder IN ('inbox','archive') LIMIT 1) AS adres
    FROM omgeving_plek p WHERE p.user_id = ? AND p.soort = 'gesprek' LIMIT 2000`).all(me) as { naar: number; adres: string | null }[]) if (r.adres && !uit.has(r.adres)) zet(r.adres, r.naar, r.adres);
  return uit;
}

export async function ideeen(me: number): Promise<Idee[]> {
  const alle = omgevingen(me); if (alle.length < 2) return [];
  const ken = bekend(me), weg = new Set(niet(me)), per = new Map<string, { naar: number; naam: string; n: number }>();
  for (const [adres, d] of mailDruk(me)) {
    const heel = ken.get(adres), domein = `@${adres.slice(adres.lastIndexOf("@") + 1)}`, wie = heel === undefined ? domein : adres, k = heel === undefined ? ken.get(domein) : heel; if (!k || !alle.some((o) => o.id === k.naar)) continue;
    // Kennen we het hele bedrijf daar ook, dan is dat één voorstel in plaats van een per persoon.
    const zoek = ken.get(domein)?.naar === k.naar ? domein : wie, er = per.get(zoek); if (weg.has(`${zoek} ${k.naar}`)) continue;
    if (er) er.n += d.in + d.uit; else per.set(zoek, { naar: k.naar, naam: ken.get(zoek)?.naam ?? k.naam, n: d.in + d.uit });
  }
  const uit: Idee[] = [];
  for (const [zoek, k] of [...per].sort((a, b) => b[1].n - a[1].n).slice(0, KIJK)) for (const van of alle) {
    if (van.id === k.naar || uit.length >= HOOGUIT) continue;
    const aantal = telLos(me, van.id, "bericht", { q: zoek }); if (aantal) uit.push({ zoek, naam: k.naam, van: van.id, naar: k.naar, aantal }); await even();
  }
  return uit;
}
