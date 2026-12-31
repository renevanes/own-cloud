/**
 * Bestanden archiveren: iemand kiest een bestand, een map of een paar dingen, ziet vooraf wat het oplevert, en zet het in het archief. Er zijn er twee:
 *
 *   archief   uit de weg op de server, en waar dat kan in de goedkope klasse. Openen kan gewoon en duurt hooguit wat langer.
 *   diep      de goedkoopste klasse. Terughalen kan uren duren en kost een klein beetje.
 *
 * De keuze staat in opslag_vast (vast.ts) en geldt voor een map ook voor wat er later bij komt; opslag_archief weet sinds wanneer en hoe. Het
 * verplaatsen zelf doet cluster/verdelen.ts, dat er nooit iets weghaalt zonder twee andere kopieën. Wat anderen mee gebruiken gaat niet zomaar mee.
 */
import { kijktMee } from "../../bestanden/delen.js";
import { blocked, fail, getFile, type FileRow } from "../../bestanden/basis.js";
import { clusterService } from "../../cluster/routes.js";
import { rekenVan } from "../../cluster/klassekosten.js";
import { KLASSE_MAX, KLASSE_MIN, SERVER_MIN, klasse, type Laag } from "../../cluster/lagen.js";
import { noteerKeuze } from "../../cluster/soortenroutes.js";
import { vergeetVaste } from "../../cluster/verdelen.js";
import { db } from "../../db.js";
import { kluismapVan } from "../../kluis/plek.js";
import { ernaast } from "../../leesdraad.js";
import { OWNER_ID } from "../../users.js";
import { telOpnieuw } from "../gebruik.js";
import { gearchiveerd, keuzeVoor, type Vast } from "../vast.js";
import { kanArchief, terugKost } from "./kan.js";

export type Door = "zelf" | "voorstel" | "regel";
export type Wijze = "archief" | "diep";
/** Zoveel kun je er tegelijk kiezen, en zoveel bestanden mogen erin zitten. */
export const PER_KEER = 500;
const MAX = 200_000;

export interface Blad { id: number; ouder: number | null; map: number; bytes: number; pad: string | null; /** Wordt gedeeld, of zit in iets wat gedeeld wordt. */ gedeeld: boolean }
/** Wat een ander kan zien: iedereen met wie iets gedeeld is, een link, een klantpagina of een gesprek. */
export const gedeeldVan = (user: number) => new Set((db.prepare(`SELECT resource_id FROM resource_shares WHERE kind='file' AND owner_id=? AND status!='declined' UNION SELECT file_id FROM file_links WHERE user_id=?
  UNION SELECT CAST(d.ding AS INTEGER) FROM klant_pagina_dingen d JOIN files f ON f.id=CAST(d.ding AS INTEGER) WHERE d.soort='bestand' AND f.user_id=? UNION SELECT b.ding FROM chat_bijlagen b JOIN files f ON f.id=b.ding WHERE b.soort='bestand' AND f.user_id=?`)
  .pluck().all(user, user, user, user) as number[]).filter((id) => kijktMee(id)));

/** De gekozen mappen en bestanden van deze gebruiker, zonder wat al in een andere gekozen map zit. */
export function gekozenDingen(user: number, ids: number[]): FileRow[] {
  const uit = [...new Set(ids)].map((id) => { const f = getFile(id); if (!f || f.user_id !== user || f.deleted_at) throw fail(404, "Dit bestand of deze map bestaat niet meer"); return f; });
  if (!uit.length) throw fail(400, "Kies eerst een bestand of een map");
  if (uit.some((f) => kluismapVan(user, f.is_folder ? f.id : f.parent_id))) throw fail(400, "Dit is een kluismap. Wat erin komt gaat naar je kluis, en staat dus niet in het archief.");
  const zelf = new Set(uit.map((f) => f.id)), op = db.prepare("SELECT parent_id FROM files WHERE id = ?").pluck();
  return uit.filter((f) => { for (let at = f.parent_id, i = 0; at !== null && at !== undefined && i < 200; i++) { if (zelf.has(at)) return false; at = op.get(at) as number | null; } return true; });
}
/** Alles wat erin zit, van boven naar beneden. Naast de cloud gelezen: een map kan heel groot zijn. */
export async function alles(user: number, dingen: FileRow[], extra: number[] = []): Promise<Blad[]> {
  const rijen = await ernaast(`WITH RECURSIVE t(id) AS (SELECT value FROM json_each(?) UNION SELECT f.id FROM files f JOIN t ON f.user_id = ? AND f.parent_id = t.id WHERE f.deleted_at IS NULL)
    SELECT f.id, f.parent_id AS ouder, f.is_folder AS map, f.size AS bytes, f.path AS pad FROM t JOIN files f ON f.id = t.id LIMIT ${MAX + 1}`).all(JSON.stringify(dingen.map((f) => f.id)), user) as Omit<Blad, "gedeeld">[];
  if (rijen.length > MAX) throw fail(413, "Dit is te veel tegelijk. Kies een map die erin zit.");
  const deelt = new Set([...gedeeldVan(user), ...extra]), per = new Map(rijen.map((r) => [r.id, { ...r, gedeeld: deelt.has(r.id) }])), op = db.prepare("SELECT parent_id FROM files WHERE id = ?").pluck();
  // Zit het in iets wat gedeeld is, dan kan een ander er ook bij.
  for (const f of dingen) for (let at = f.parent_id, i = 0; at !== null && at !== undefined && i < 200; i++) { if (deelt.has(at)) { per.get(f.id)!.gedeeld = true; break; } at = op.get(at) as number | null; }
  const kijk = (b: Blad): boolean => { if (b.gedeeld) return true; const o = b.ouder === null ? undefined : per.get(b.ouder); return (b.gedeeld = !!o && kijk(o)); };
  for (const b of per.values()) kijk(b);
  return [...per.values()];
}

/** Wat een GB per maand scheelt in deze klasse. Alleen in een werkopslag: in een back-up blijft wat er al staat zoals het is. Null: een prijs is onbekend. */
export function scheeltPerGb(diep: boolean): number | null {
  const svc = clusterService(), reken = svc && rekenVan(svc); let som = 0;
  for (const s of svc?.cfg.stores ?? []) {
    const laag: Laag | null = s.purpose !== "replica" ? null : diep && klasse(s, "archief") ? "archief" : klasse(s, "zuinig") ? "zuinig" : null; if (!laag) continue;
    // Is het onder de streep niet goedkoper, dan gaat er niets heen (klassekosten.ts) en scheelt het ook niets.
    const per = reken!.scheelt(s, laag, 1e9, null); if (per === null) return null;
    if (laag === "archief" || reken!.loont(s, 1e9, null)) som += Math.max(0, per);
  }
  return som;
}
function scheelt(bladen: Blad[], diep: boolean): number | null {
  const per = scheeltPerGb(diep); return per === null ? null : (per * bladen.reduce((a, b) => a + (!b.map && b.bytes >= KLASSE_MIN && b.bytes <= KLASSE_MAX ? b.bytes : 0), 0)) / 1e9;
}
/** `houd`: wat op het toestel van wie dit vraagt offline bewaard wordt. */
export async function vooraf(user: number, ids: number[], houd: number[] = []) {
  const kan = kanArchief(), dingen = gekozenDingen(user, ids), bladen = await alles(user, dingen, houd), los = bladen.filter((b) => !b.map), vrij = los.filter((b) => !b.gedeeld), svc = clusterService();
  const som = (l: Blad[]) => l.reduce((a, b) => a + b.bytes, 0), gb = (l: Blad[]) => som(l) / 1e9, terug = svc && kan.diep ? terugKost(svc) : null, van = keuzeVoor(db);
  const tel = (l: Blad[]) => ({ aantal: l.length, bytes: som(l), server: som(l.filter((b) => b.bytes >= SERVER_MIN && b.pad && !svc?.elders.has(b.pad))), klein: l.filter((b) => b.bytes < SERVER_MIN).length,
    archief: { scheelt: scheelt(l, false) }, diep: { scheelt: scheelt(l, true), terug: terug === null ? null : terug * gb(l) } });
  return { kan, al: los.filter((b) => gearchiveerd(van(b.id)?.wijze)).length, gedeeld: los.length - vrij.length, zonder: tel(vrij), met: tel(los) };
}

const wisKeuze = (id: number) => { db.prepare("DELETE FROM opslag_vast WHERE file_id = ?").run(id); db.prepare("DELETE FROM opslag_archief WHERE file_id = ?").run(id); };
/** Eén keuze vastleggen, of (null) weghalen. In een transactie van de aanroeper. */
export function zetKeuze(f: { id: number; user_id: number }, wijze: Vast | null, door: Door = "zelf", nu = Date.now()) {
  if (!wijze) return wisKeuze(f.id);
  db.prepare("INSERT INTO opslag_vast (file_id, user_id, wijze) VALUES (?,?,?) ON CONFLICT(file_id) DO UPDATE SET wijze = excluded.wijze").run(f.id, f.user_id, wijze);
  if (gearchiveerd(wijze)) db.prepare("INSERT INTO opslag_archief (file_id, user_id, sinds, door) VALUES (?,?,?,?) ON CONFLICT(file_id) DO UPDATE SET sinds = excluded.sinds, door = excluded.door").run(f.id, f.user_id, nu, door);
  else db.prepare("DELETE FROM opslag_archief WHERE file_id = ?").run(f.id);
}
/** Na een keuze: de naam in het logboek van de eigenaar, en meteen aan de slag. */
export function naKeuze(user: number, wat: { naar: string; naam: string }[]) {
  if (user === OWNER_ID) noteerKeuze(user, wat.slice(0, 5).map((w) => ({ wat: "vast", ...w }))); // de naam van een bestand van een ander hoort de eigenaar niet te zien
  const svc = clusterService(); if (svc) { vergeetVaste(svc); svc.verdeelNu(); }
}
/** Mag dit nu? De reden als het niet kan. */
export function eisArchief(wijze?: string) {
  const dicht = blocked(); if (dicht) throw fail(503, dicht);
  const kan = kanArchief(); if (kan.waarom) throw fail(409, kan.waarom);
  if (wijze === "diep" && !kan.diep) throw fail(409, "Geen van je opslagplaatsen heeft een diep archief. Gewoon archiveren kan wel.");
}

/** Naar het archief. `ook`: ook wat je deelt of offline bewaart. Geeft terug wat er gebeurde, en wat er al stond voor Ongedaan maken. */
export async function archiveer(user: number, ids: number[], wijze: Wijze, o: { ook?: boolean; houd?: number[]; door?: Door } = {}) {
  eisArchief(wijze);
  const dingen = gekozenDingen(user, ids), bladen = await alles(user, dingen, o.houd), per = new Map(bladen.map((b) => [b.id, b])), mee = dingen.filter((f) => o.ook || !per.get(f.id)!.gedeeld);
  if (!mee.length) throw fail(409, "Dit deel je met anderen of staat offline op je toestel. Zet het vinkje erbij als het toch mag.");
  const los = bladen.filter((b) => !b.map && (o.ook || !b.gedeeld)), nu = Date.now();
  telOpnieuw();
  db.transaction(() => {
    const oud = new Set(db.prepare("SELECT file_id FROM opslag_vast WHERE user_id = ? AND wijze <> 'snel'").pluck().all(user) as number[]), gekozen = new Set(mee.map((f) => f.id));
    // Wat eronder eerder anders gekozen was, gaat nu mee met de map. Alleen wat altijd snel moet blijven, blijft dat.
    for (const b of bladen) if (oud.has(b.id) && !gekozen.has(b.id)) wisKeuze(b.id);
    for (const f of mee) zetKeuze(f, wijze, o.door, nu);
    // Het bovenste wat gedeeld wordt blijft gewoon staan, met alles erin.
    if (!o.ook) for (const b of bladen) if (b.gedeeld && !gekozen.has(b.id) && per.get(b.ouder ?? -1)?.gedeeld === false) zetKeuze({ id: b.id, user_id: user }, "gewoon");
  })();
  naKeuze(user, mee.map((f) => ({ naar: wijze, naam: f.name })));
  return { aantal: los.length, bytes: los.reduce((a, b) => a + b.bytes, 0), overgeslagen: bladen.filter((b) => !b.map).length - los.length };
}
