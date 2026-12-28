/**
 * De klantpagina: je klant opent één link en ziet wat jij voor hem klaarzette. Hier staat wat er bewaard wordt.
 *
 * Er komt alleen iets op de pagina als je dat zelf aanzet, per stuk of met een keuze als "nieuwe facturen vanzelf". Het dossier van de
 * klant (mail, notities, uren, contactmomenten) is er nooit te zien. Trek je de link in, dan blijft staan wat je klaarzette; een nieuwe
 * link heeft altijd een ander adres.
 */
import crypto from "node:crypto";
import { linkHooguit, nieuweLink, type Slot } from "../bestanden/linkslot.js";
import { openJson, sealJson } from "../cluster/crypto.js";
import { runtime } from "../cluster/runtime.js";
import { config } from "../config.js";
import { db } from "../db.js";
import { registreerVertrek } from "../vertrek/index.js";

export const KLANTPAGINA_FEATURE = "klantpagina-v1";
registreerVertrek({ id: "klantpagina", naam: "Klantpagina's", tabellen: ["klant_paginas", "klant_pagina_dingen", "klant_vragen"] });

export const SOORTEN = ["offerte", "tekenen", "factuur", "uren", "vragen", "afspraak", "bestand"] as const;
export type Soort = (typeof SOORTEN)[number];
/** Wat vanzelf op de pagina kan komen op het moment dat het klaar is. */
export const VANZELF = ["offerte", "tekenen", "factuur", "uren"] as const;
export type Vanzelf = (typeof VANZELF)[number];
export const MAX_DINGEN = 2000;

export interface Pagina extends Omit<Slot, "token_hash"> {
  user_id: number; klant_id: string; token_hash: string | null; link: string | null; tekst: string; vragen: number; boeken: string | null; vanzelf: string;
  opened: number; last_opened: number | null; gemaakt: number; gewijzigd: number;
}
export interface Vraag { id: string; user_id: number; klant_id: string; naam: string; tekst: string; gemaakt: number; antwoord: string; beantwoord: number | null }
export const dicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(KLANTPAGINA_FEATURE) ? "Je servers worden nog bijgewerkt. Een klantpagina kan zodra alle dataservers de nieuwste versie draaien." : null);

export const paginaVan = (me: number, klant: string) => db.prepare("SELECT * FROM klant_paginas WHERE klant_id = ? AND user_id = ?").get(klant, me) as Pagina | undefined;
/** De pagina van deze klant; bestaat hij nog niet, dan komt hij er, zonder link. */
export function maakPagina(me: number, klant: string): Pagina {
  const nu = Date.now(); db.prepare("INSERT OR IGNORE INTO klant_paginas (id, user_id, klant_id, gemaakt, gewijzigd) VALUES (?,?,?,?,?)").run(crypto.randomUUID(), me, klant, nu, nu);
  return paginaVan(me, klant)!;
}
export const vanzelfVan = (p: Pick<Pagina, "vanzelf">) => p.vanzelf.split(",").filter((s): s is Vanzelf => (VANZELF as readonly string[]).includes(s));
/** Wat je op de pagina zette, per soort. Of het er nog is, kijkt dingen.ts na. */
export function gekozen(p: Pick<Pagina, "id">) {
  const uit = Object.fromEntries(SOORTEN.map((s) => [s, new Set<string>()])) as Record<Soort, Set<string>>;
  for (const r of db.prepare("SELECT soort, ding FROM klant_pagina_dingen WHERE pagina_id = ?").all(p.id) as { soort: Soort; ding: string }[]) uit[r.soort]?.add(r.ding);
  return uit;
}
export const zetOp = (p: Pick<Pagina, "id" | "user_id">, soort: Soort, ding: string) => db.prepare("INSERT OR IGNORE INTO klant_pagina_dingen (pagina_id, user_id, soort, ding, gemaakt) VALUES (?,?,?,?,?)").run(p.id, p.user_id, soort, ding, Date.now());
export const haalAf = (p: Pick<Pagina, "id">, soort: Soort, ding: string) => db.prepare("DELETE FROM klant_pagina_dingen WHERE pagina_id = ? AND soort = ? AND ding = ?").run(p.id, soort, ding);
/** Aanroepen op het moment dat een offerte, factuur of urenbriefje klaar is. Doet alleen iets als je dat bij deze klant aanzette. */
export function vanzelfErop(me: number, klant: string, soort: Vanzelf, ding: string) {
  if (dicht()) return;
  const p = paginaVan(me, klant); if (p && vanzelfVan(p).includes(soort)) zetOp(p, soort, ding);
}
/** Een klant gaat weg: de pagina en de vragen ook. Aanroepen binnen een transactie. */
export function wisKlantpagina(klant: string) {
  db.prepare("DELETE FROM klant_pagina_dingen WHERE pagina_id IN (SELECT id FROM klant_paginas WHERE klant_id = ?)").run(klant);
  for (const t of ["klant_paginas", "klant_vragen"]) db.prepare(`DELETE FROM ${t} WHERE klant_id = ?`).run(klant);
}

// ───────── De link ─────────

const sleutel = () => crypto.createHash("sha256").update(`klantpagina:${config.sessionSecret}`).digest();
export const actief = (p: Pick<Pagina, "token_hash" | "expires">, nu = Date.now()) => !!p.token_hash && p.expires > nu;
/** Het geheime deel van de link, zodat je hem nog eens kunt kopiëren. null: hij is er niet, of hij is niet meer te lezen (dan kan een nieuwe). */
export function tokenVan(p: Pagina): string | null {
  if (!p.link || !p.token_hash) return null;
  try { return openJson<string>(sleutel(), Buffer.from(p.link, "base64"), `klantpagina:${p.id}`); } catch { return null; }
}
/**
 * Maak de link, of wijzig de link die er is. `dagen` en `wachtwoord` weglaten = laten zoals het is; een leeg wachtwoord = eraf. `nieuw`: een
 * ander adres, het oude werkt dan meteen niet meer.
 */
export function zetLink(p: Pagina, vraag: { dagen?: number; wachtwoord?: string; nieuw?: boolean }) {
  const l = nieuweLink(p.user_id, { ...vraag, dagen: vraag.dagen ?? linkHooguit(p.user_id) }), tot = vraag.dagen === undefined && actief(p) ? p.expires : l.expires, zelfde = !vraag.nieuw && p.token_hash !== null && tokenVan(p) !== null, slot = vraag.wachtwoord === undefined ? p.password_hash : l.wachtwoord;
  if (zelfde) db.prepare("UPDATE klant_paginas SET expires=?, password_hash=?, gewijzigd=? WHERE id=?").run(tot, slot, l.created, p.id);
  else db.prepare("UPDATE klant_paginas SET token_hash=?, link=?, expires=?, password_hash=?, opened=0, last_opened=NULL, gewijzigd=? WHERE id=?").run(l.hash, sealJson(sleutel(), l.token, `klantpagina:${p.id}`).toString("base64"), tot, slot, l.created, p.id);
}
export const trekIn = (p: Pagina) => db.prepare("UPDATE klant_paginas SET token_hash=NULL, link=NULL, password_hash=NULL, expires=0, gewijzigd=? WHERE id=?").run(Date.now(), p.id);

// ───────── Vragen van je klant ─────────

export const vragenVan = (klant: string, aantal = 100) => db.prepare("SELECT * FROM klant_vragen WHERE klant_id = ? ORDER BY gemaakt DESC, id LIMIT ?").all(klant, aantal) as Vraag[];
