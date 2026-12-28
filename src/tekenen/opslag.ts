/**
 * Een pdf of contract laten ondertekenen: wat er bewaard wordt.
 *
 * Een stuk begint als concept. Zet je het klaar, dan ligt het bestand vast (src/bestanden/bewaard.ts) en krijgt iedereen die moet tekenen een eigen link, die
 * je zelf stuurt: wij mailen niets. Heeft iedereen getekend, dan maken we één nieuwe pdf met de handtekeningen en een bewijspagina (klaar.ts).
 */
import crypto from "node:crypto";
import { hashPassword } from "../auth.js";
import { fail, getFile, type FileRow } from "../bestanden/basis.js";
import { bewaar, laatVrij, vastTot } from "../bestanden/bewaard.js";
import { linkHooguit, nieuweLink } from "../bestanden/linkslot.js";
import { openJson, sealJson } from "../cluster/crypto.js";
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { config } from "../config.js";
import { db, getSetting, setSetting } from "../db.js";
import { registreerVertrek } from "../vertrek/index.js";
import type { Veld } from "./pdfdraad.js";

export const DEEL = "tekenen", TEKENEN_FEATURE = "tekenen-v1", DAG = 864e5;
FEATURES.push(TEKENEN_FEATURE);
registreerVertrek({ id: DEEL, naam: "Ondertekende stukken", tabellen: ["teken_stukken", "teken_mensen", "teken_log", "teken_teksten"] });
registreerVertrek({ id: "tekenen-eigen", naam: "Instellingen van Ondertekenen", eigen: true, wissen: (wie) => { db.prepare("DELETE FROM settings WHERE key = ?").run(sleutelKeuzes(wie)); } });

export type Status = "concept" | "open" | "maken" | "klaar" | "nee" | "ingetrokken";
export interface Stuk {
  id: string; user_id: number; klant_id: string | null; titel: string; bericht: string; status: Status; taal: string; file_id: number | null; sha256: string | null; grootte: number; bladen: string; had: number;
  dagen: number | null; code: number; klaar_id: number | null; klaar_sha: string | null; klaar_op: number | null; fout: string; contract: string | null; basis: string; gemaakt: number; gewijzigd: number;
}
export interface Mens {
  id: string; stuk_id: string; user_id: number; nr: number; naam: string; mail: string; ik: number; veld: string | null; token_hash: string | null; link: string | null; password_hash: string | null; expires: number;
  opened: number; first_opened: number | null; last_opened: number | null; status: "wacht" | "getekend" | "nee"; op: number | null; tekende: string; lijnen: string | null; reden: string; ip: string; toestel: string; code: number;
}
export interface Regel { id: string; op: number; wat: Wat; wie: string }
export type Wat = "klaargezet" | "geopend" | "getekend" | "nee" | "verlengd" | "link" | "klaar" | "ingetrokken";
export const MAX_STUKKEN = 500, MAX_MENSEN = 8, MAX_BYTES = 25e6;

export const dicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(TEKENEN_FEATURE) ? "Je servers worden nog bijgewerkt. Ondertekenen kan zodra alle dataservers de nieuwste versie draaien." : null);
export const haal = (id: string) => db.prepare("SELECT * FROM teken_stukken WHERE id = ?").get(id) as Stuk | undefined;
export const mensenVan = (stuk: string) => db.prepare("SELECT * FROM teken_mensen WHERE stuk_id = ? ORDER BY nr, id").all(stuk) as Mens[];
export const logVan = (stuk: string) => db.prepare("SELECT id, op, wat, wie FROM teken_log WHERE stuk_id = ? ORDER BY op, id").all(stuk) as Regel[];
export const log = (s: Pick<Stuk, "id" | "user_id">, wat: Wat, wie = "", op = Date.now()) => db.prepare("INSERT INTO teken_log (id,stuk_id,user_id,op,wat,wie) VALUES (?,?,?,?,?,?)").run(crypto.randomUUID(), s.id, s.user_id, op, wat, wie);
export const veldVan = (m: Pick<Mens, "veld">): Veld | null => (m.veld ? JSON.parse(m.veld) as Veld : null);
export const raak = (id: string) => db.prepare("UPDATE teken_stukken SET gewijzigd = ? WHERE id = ?").run(Date.now(), id);
/** Tekst van een bezoeker: geen onzichtbare tekens, niet te lang. */
export const schoon = (s: unknown, max: number) => String(s ?? "").replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max);

// ───────── Wat je standaard kiest ─────────

export interface Keuzes { /** null = zo lang als een link bij jou standaard werkt */ dagen: number | null; code: boolean; ik: boolean }
const sleutelKeuzes = (me: number) => `tekenen:${me}`;
export const keuzesVan = (me: number): Keuzes => { let k = {}; try { k = JSON.parse(getSetting(sleutelKeuzes(me)) ?? "{}"); } catch { /* dan de gewone */ } return { dagen: null, code: true, ik: true, ...k }; };
export const zetKeuzes = (me: number, k: Partial<Keuzes>) => { setSetting(sleutelKeuzes(me), JSON.stringify({ ...keuzesVan(me), ...k })); return keuzesVan(me); };

// ───────── Het bestand ligt vast ─────────

const wat = (s: Pick<Stuk, "id">) => `teken:${s.id}`;
/** Niemand mag tekenen voor iets anders dan er op het scherm stond. Ligt het al vast voor je administratie, dan blijft dat zo. */
export const legVast = (s: Pick<Stuk, "id" | "user_id">, file: number) => { if (!vastTot(file)) bewaar(file, s.user_id, wat(s), "9999-12-31"); };
export function maakLos(s: Pick<Stuk, "id">) {
  const files = db.prepare("SELECT file_id FROM bewaard WHERE wat = ?").pluck().all(wat(s)) as number[]; laatVrij(wat(s));
  // Hoort dezelfde pdf ook bij een ander stuk dat nog loopt of klaar is, dan blijft hij daarvoor vastliggen.
  for (const f of files) { const ander = db.prepare("SELECT id, user_id FROM teken_stukken WHERE id <> ? AND status IN ('open','maken','klaar') AND (file_id = ? OR klaar_id = ?) LIMIT 1").get(s.id, f, f) as Pick<Stuk, "id" | "user_id"> | undefined; if (ander) legVast(ander, f); }
}
export function bestandVan(s: Pick<Stuk, "file_id" | "user_id">): FileRow {
  const f = s.file_id === null ? undefined : getFile(s.file_id);
  if (!f || f.deleted_at || f.user_id !== s.user_id || !f.path) throw fail(404, "De pdf is er niet meer. Kies een andere.");
  return f;
}
export function wis(s: Pick<Stuk, "id">) { maakLos(s); for (const t of ["teken_mensen", "teken_log"]) db.prepare(`DELETE FROM ${t} WHERE stuk_id = ?`).run(s.id); db.prepare("DELETE FROM klant_pagina_dingen WHERE soort = 'tekenen' AND ding = ?").run(s.id); db.prepare("DELETE FROM teken_stukken WHERE id = ?").run(s.id); }

// ───────── De links ─────────

const sleutel = () => crypto.createHash("sha256").update(`tekenen:${config.sessionSecret}`).digest();
export interface Geheim { token: string; code: string }
/** De link en de code, zodat je ze nog eens kunt doorgeven. null: er is er geen, of hij is niet meer te lezen (dan kan een nieuwe). */
export function geheimVan(m: Pick<Mens, "id" | "link" | "token_hash">): Geheim | null {
  if (!m.link || !m.token_hash) return null;
  try { return openJson<Geheim>(sleutel(), Buffer.from(m.link, "base64"), `tekenen:${m.id}`); } catch { return null; }
}
/** Een nieuwe link voor deze persoon; een eerdere werkt dan niet meer. */
export function geefLink(m: Pick<Mens, "id" | "user_id">, dagen: number | undefined, metCode: boolean) {
  const l = nieuweLink(m.user_id, { dagen }), code = metCode ? String(crypto.randomInt(0, 1e6)).padStart(6, "0") : "";
  db.prepare("UPDATE teken_mensen SET token_hash=?, link=?, password_hash=?, expires=? WHERE id=?").run(l.hash, sealJson(sleutel(), { token: l.token, code } satisfies Geheim, `tekenen:${m.id}`).toString("base64"), code ? hashPassword(code) : null, l.expires, m.id);
}
export const sluitLinks = (s: Pick<Stuk, "id">) => db.prepare("UPDATE teken_mensen SET token_hash=NULL, link=NULL, password_hash=NULL, expires=0 WHERE stuk_id=?").run(s.id);
/** Eén link dicht; een nieuwe maken kan daarna gewoon. Geeft van wie het stuk is. */
export const sluitLink = (mens: string) => db.prepare("UPDATE teken_mensen SET token_hash=NULL, link=NULL, password_hash=NULL, expires=0 WHERE id=? AND token_hash IS NOT NULL RETURNING user_id").pluck().get(mens) as number | undefined;
/** Laat alle links van dit stuk zo lang werken, vanaf nu. Korter maken doet dit nooit. */
export const verleng = (s: Pick<Stuk, "id" | "user_id">, dagen: number, nu = Date.now()) => db.prepare("UPDATE teken_mensen SET expires = MAX(expires, ?) WHERE stuk_id = ? AND token_hash IS NOT NULL").run(nu + Math.min(dagen, linkHooguit(s.user_id)) * DAG, s.id);
