/**
 * Wat mag er naar het archief, en wie beslist dat? Standaard stelt de cloud voor wat een jaar niet open was, en gebeurt er niets zonder ja. Per map en
 * per soort kan iemand iets anders kiezen: eerder, dieper, vanzelf of nooit. De dichtstbijzijnde map gaat voor, dan de soort, dan de rest.
 *
 * Een map die helemaal oud is gaat in zijn geheel; anders alleen de bestanden die oud zijn. Nooit mee gaan: wat gedeeld wordt, wat iemand op een
 * toestel offline bewaart, een Kluismap, en alles waarvoor al iets gekozen is. Het tellen gebeurt naast de cloud, één rij per map.
 */
import crypto from "node:crypto";
import { blocked, fail, getFile } from "../../bestanden/basis.js";
import { SERVER_MIN } from "../../cluster/lagen.js";
import { runtime } from "../../cluster/runtime.js";
import { FEATURES } from "../../cluster/updates.js";
import { db } from "../../db.js";
import { kluismapVan, kluismappen } from "../../kluis/plek.js";
import { ernaast } from "../../leesdraad.js";
import { doetMee, getUser, listUsers } from "../../users.js";
import { bewaarGebruik } from "../gebruik.js";
import { archiveer, eisArchief, gedeeldVan, scheeltPerGb, type Wijze } from "./index.js";
import { kanArchief } from "./kan.js";

export const REGELS_FEATURE = "opslag-archiefregels-v1";
FEATURES.push(REGELS_FEATURE);

const DAG = 864e5;
/** Hoe lang iets niet open was. */
export const DAGEN = [30, 90, 180, 365, 730, 1825] as const;
/** Bestanden herkennen we aan hun naam; de rest hoort bij geen soort. */
export const TYPE: Record<string, string[]> = {
  film: ["mp4", "mov", "m4v", "avi", "mkv", "webm", "3gp", "mpg", "mts"], foto: ["jpg", "jpeg", "png", "webp", "avif", "bmp", "gif", "tif", "tiff", "heic", "heif", "dng", "psd"], geluid: ["mp3", "m4a", "wav", "flac", "ogg", "opus", "aac"],
  document: ["pdf", "doc", "docx", "odt", "rtf", "xls", "xlsx", "ods", "csv", "ppt", "pptx", "odp", "txt", "md", "pages", "numbers", "key", "epub"], zip: ["zip", "rar", "7z", "tar", "gz", "tgz", "iso", "dmg", "bak"],
};
export type Hoe = "voorstel" | "vanzelf" | "niets";
export type Soort = "alles" | "map" | "type";
export interface Regel { id: string; user_id: number; soort: Soort; ding: string; dagen: number; wijze: Wijze; hoe: Hoe; gezet: number }
/** Onze keuze, tot iemand zelf iets kiest (keuze van Rene, 29-12-2026: voorstellen, en pas archiveren na een ja). */
export const STANDAARD = { dagen: 365, wijze: "archief", hoe: "voorstel" } as const;
/** Wie iets overslaat hoort er een jaar niets over. */
const OVERSLAAN = 365 * DAG;
export const kanRegels = () => kanArchief().archief && !runtime.featureMissing(REGELS_FEATURE);

export const regelsVan = (user: number) => db.prepare("SELECT * FROM archief_regels WHERE user_id = ? ORDER BY soort = 'alles' DESC, soort, gezet").all(user) as Regel[];
/** De regels zoals het scherm ze laat zien, met de standaard als er zelf niets gekozen is. */
export function toonRegels(user: number) {
  const eigen = regelsVan(user), naam = (r: Regel) => { const f = r.soort === "map" ? getFile(Number(r.ding)) : null; return f && !f.deleted_at ? f.name : null; };
  const lijst = eigen.filter((r) => r.soort !== "map" || naam(r)).map(({ user_id: _, ...r }) => ({ ...r, naam: naam(r as Regel), eigen: true }));
  return lijst.some((r) => r.soort === "alles") ? lijst : [{ id: "", soort: "alles" as const, ding: "", ...STANDAARD, gezet: 0, naam: null, eigen: false }, ...lijst];
}
const eis = () => { const dicht = blocked() ?? (runtime.featureMissing(REGELS_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null); if (dicht) throw fail(503, dicht); };
export function zetRegel(user: number, r: Pick<Regel, "soort" | "dagen" | "wijze" | "hoe"> & { ding?: string }) {
  eis(); let ding = "";
  if (r.soort === "type") { if (!r.ding || !(r.ding in TYPE)) throw fail(400, "Deze soort bestaat niet"); ding = r.ding; }
  if (r.soort === "map") {
    const f = getFile(Number(r.ding)); if (!f || f.user_id !== user || !f.is_folder || f.deleted_at) throw fail(404, "Deze map bestaat niet meer");
    if (kluismapVan(user, f.id)) throw fail(400, "Dit is een kluismap. Wat erin komt gaat naar je kluis, en staat dus niet in het archief."); ding = String(f.id);
  }
  if (r.hoe !== "niets" && r.wijze === "diep" && !kanArchief().diep) throw fail(409, "Geen van je opslagplaatsen heeft een diep archief. Gewoon archiveren kan wel.");
  db.prepare("INSERT INTO archief_regels (id, user_id, soort, ding, dagen, wijze, hoe, gezet) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(user_id, soort, ding) DO UPDATE SET dagen = excluded.dagen, wijze = excluded.wijze, hoe = excluded.hoe, gezet = excluded.gezet")
    .run(crypto.randomUUID(), user, r.soort, ding, r.dagen, r.wijze, r.hoe, Date.now());
}
export function wisRegel(user: number, id: string) { eis(); if (!db.prepare("DELETE FROM archief_regels WHERE id = ? AND user_id = ?").run(id, user).changes) throw fail(404, "Deze regel bestaat niet meer"); }

/** Wat er bij elkaar hoort: een hele map, of de oude bestanden die los in een map staan (`map` null = bovenaan). */
export interface Groep { sleutel: string; heel: boolean; map: number | null; naam: string | null; pad: string; aantal: number; bytes: number; laatst: number; wijze: Wijze }
type Tel = [ouder: number | null, type: string | null, trap: number, vrij: number, n: number, bytes: number, groot: number, grootBytes: number, laatst: number];

/** Nooit geopend sinds we dat bijhouden: dan telt wanneer het kwam of veranderde. */
const LAATST = "COALESCE(g.laatst, MAX(f.created, MIN(f.updated, @nu)))", TRAP = `(SELECT COUNT(*) FROM json_each('${JSON.stringify(DAGEN)}') d WHERE @nu - ${LAATST} >= d.value * ${DAG})`;
const TYPE_SQL = ["CASE", ...Object.entries(TYPE).map(([t, ext]) => `WHEN EXISTS (SELECT 1 FROM json_each('${JSON.stringify(ext)}') e WHERE f.name LIKE '%.' || e.value) THEN '${t}'`), "END"].join(" ");
/** Van deze bestanden en mappen niet: gedeeld, offline bewaard, zelf iets voor gekozen of overgeslagen. */
const DICHT = `WITH dicht(id) AS (SELECT value FROM json_each(@deelt) UNION ALL SELECT file_id FROM opslag_vast WHERE user_id = @user UNION ALL SELECT file_id FROM archief_nee WHERE user_id = @user AND tot > @nu
  UNION ALL SELECT o.file_id FROM offline_houd o JOIN auth_sessions s ON s.id = o.sessie WHERE o.user_id = @user AND s.revoked = 0 AND s.expires > @nu AND s.generation = @gen)`;
const BRON = "FROM files f LEFT JOIN bestand_gebruik g ON g.rel = f.path WHERE f.user_id = @user AND f.is_folder = 0 AND f.deleted_at IS NULL";

function kiezer(user: number) {
  const regels = regelsVan(user), basis: Pick<Regel, "dagen" | "wijze" | "hoe"> = regels.find((r) => r.soort === "alles") ?? STANDAARD, per = (soort: Soort) => new Map(regels.filter((r) => r.soort === soort).map((r) => [r.ding, r])), map = per("map"), type = per("type");
  return { heeft: (hoe: Hoe) => [basis, ...regels].some((r) => r.hoe === hoe), map: (id: number) => map.get(String(id)), voor: (vanMap: Regel | undefined, soort: string | null) => vanMap ?? type.get(soort ?? "") ?? basis };
}
const past = (r: Pick<Regel, "dagen" | "hoe">, hoe: Hoe, trap: number) => r.hoe === hoe && (DAGEN[trap - 1] ?? 0) >= r.dagen;

/** Alles wat nu aan de beurt is bij regels die zo werken. `houd`: wat op dit toestel offline staat. */
export async function groepen(user: number, hoe: Exclude<Hoe, "niets">, houd: number[] = [], nu = Date.now()): Promise<Groep[]> {
  const kies = kiezer(user); if (!kies.heeft(hoe)) return [];
  bewaarGebruik();
  const p = { user, nu, gen: getUser(user)?.sessionGen ?? 0, deelt: JSON.stringify([...gedeeldVan(user), ...houd]) }, baan = hoe === "vanzelf" ? "achtergrond" : "mensen";
  const mappen = await ernaast(`${DICHT} SELECT f.id, f.parent_id, f.name, f.id IN (SELECT id FROM dicht) FROM files f WHERE f.user_id = @user AND f.is_folder = 1 AND f.deleted_at IS NULL`, baan).raw<[number, number | null, string, number]>().all(p);
  const tellen = await ernaast(`${DICHT}, b AS (SELECT f.parent_id AS ouder, ${TYPE_SQL} AS type, ${LAATST} AS laatst, ${TRAP} AS trap, f.id NOT IN (SELECT id FROM dicht) AS vrij, f.size AS bytes ${BRON})
    SELECT ouder, type, trap, vrij, COUNT(*), SUM(bytes), SUM(bytes >= ${SERVER_MIN}), SUM(CASE WHEN bytes >= ${SERVER_MIN} THEN bytes ELSE 0 END), MAX(laatst) FROM b GROUP BY ouder, type, trap, vrij`, baan).raw<Tel>().all(p);

  const kluis = new Set(kluismappen(user).map((f) => f.id)), map = new Map(mappen.map(([id, ouder, naam, dicht]) => [id, { ouder, naam, dicht: !!dicht || kluis.has(id) }]));
  /** De eerste map omhoog waar `kijk` iets over zegt. */
  const omhoog = <T>(id: number | null, kijk: (id: number) => T | undefined): T | undefined => { for (let at = id, i = 0; at !== null && i < 200; i++) { const t = kijk(at); if (t !== undefined) return t; at = map.get(at)?.ouder ?? null; } return undefined; };
  const dicht = (id: number | null) => !!omhoog(id, (x) => (map.get(x)?.dicht === false ? undefined : true)); // een map die we niet kennen ligt in de prullenbak
  interface Deel { n: number; bytes: number; groot: number; grootBytes: number; laatst: number }
  /** `alles`: hoeveel bestanden er zijn. `per`: wat ervan mag, voor elk archief apart. */
  interface Stand { alles: number; per: Map<Wijze, Deel> }
  const bij = (s: Stand, wijze: Wijze, d: Deel) => { const o = s.per.get(wijze) ?? { n: 0, bytes: 0, groot: 0, grootBytes: 0, laatst: 0 }; s.per.set(wijze, { n: o.n + d.n, bytes: o.bytes + d.bytes, groot: o.groot + d.groot, grootBytes: o.grootBytes + d.grootBytes, laatst: Math.max(o.laatst, d.laatst) }); };
  const eigen = new Map<number | null, Stand>();
  for (const [ouder, type, trap, vrij, n, bytes, groot, grootBytes, laatst] of tellen) {
    const s = eigen.get(ouder) ?? { alles: 0, per: new Map() }, r = kies.voor(omhoog(ouder, kies.map), type); eigen.set(ouder, s); s.alles += n;
    if (vrij && past(r, hoe, trap) && !dicht(ouder)) bij(s, r.wijze, { n, bytes, groot, grootBytes, laatst });
  }
  // Van onder naar boven: een map gaat in zijn geheel als alles erin mag, op dezelfde manier.
  const kinderen = new Map<number | null, number[]>(); for (const [id, m] of map) { const l = kinderen.get(m.ouder); if (l) l.push(id); else kinderen.set(m.ouder, [id]); }
  const heel = new Map<number, Stand | null>(), volgorde = [...(kinderen.get(null) ?? [])]; for (let i = 0; i < volgorde.length; i++) volgorde.push(...(kinderen.get(volgorde[i]) ?? []));
  for (const id of [...volgorde].reverse()) {
    const zelf = eigen.get(id), s: Stand = { alles: zelf?.alles ?? 0, per: new Map(zelf?.per) }, onder = (kinderen.get(id) ?? []).map((k) => heel.get(k)!);
    for (const x of onder) if (x) { s.alles += x.alles; for (const [w, d] of x.per) bij(s, w, d); }
    heel.set(id, !map.get(id)!.dicht && onder.every(Boolean) && s.per.size <= 1 && [...s.per.values()].reduce((a, d) => a + d.n, 0) === s.alles ? s : null);
  }
  const pad = (id: number | null) => { const uit: string[] = []; omhoog(id, (x) => { const m = map.get(x); if (m) uit.unshift(m.naam); return undefined; }); return uit.join(" / "); };
  const uit: Groep[] = [], loop: (number | null)[] = [null], sleutel = (heel: boolean, id: number | null, w: Wijze) => `${heel ? "heel" : "los"}:${id ?? 0}:${w}`;
  while (loop.length) {
    const id = loop.pop()!, m = id === null ? null : map.get(id)!, s = id === null ? null : heel.get(id);
    if (s) { for (const [wijze, d] of s.per) if (d.groot) uit.push({ sleutel: sleutel(true, id, wijze), heel: true, map: id, naam: m!.naam, pad: pad(m!.ouder), aantal: d.n, bytes: d.bytes, laatst: d.laatst, wijze }); continue; }
    for (const [wijze, d] of eigen.get(id)?.per ?? []) if (d.groot) uit.push({ sleutel: sleutel(false, id, wijze), heel: false, map: id, naam: m?.naam ?? null, pad: m ? pad(m.ouder) : "", aantal: d.groot, bytes: d.grootBytes, laatst: d.laatst, wijze });
    loop.push(...(kinderen.get(id) ?? []));
  }
  return uit.sort((a, b) => b.bytes - a.bytes);
}
/** De bestanden (of de ene map) van een groep. */
async function dingen(user: number, g: Groep, hoe: Hoe, houd: number[], nu: number): Promise<number[]> {
  if (g.heel) return [g.map!];
  const kies = kiezer(user), p = { user, nu, gen: getUser(user)?.sessionGen ?? 0, deelt: JSON.stringify([...gedeeldVan(user), ...houd]), map: g.map }, op = db.prepare("SELECT parent_id FROM files WHERE id = ?").pluck();
  let regel: Regel | undefined; for (let at = g.map, i = 0; at !== null && !regel && i < 200; i++) { regel = kies.map(at); at = op.get(at) as number | null; }
  const rijen = await ernaast(`${DICHT} SELECT f.id, ${TYPE_SQL}, ${TRAP} ${BRON} AND f.parent_id IS @map AND f.size >= ${SERVER_MIN} AND f.id NOT IN (SELECT id FROM dicht)`, hoe === "vanzelf" ? "achtergrond" : "mensen").raw<[number, string | null, number]>().all(p);
  return rijen.filter(([, type, trap]) => { const r = kies.voor(regel, type); return past(r, hoe, trap) && r.wijze === g.wijze; }).map(([id]) => id);
}

const som = (l: Groep[]) => ({ aantal: l.reduce((a, g) => a + g.aantal, 0), bytes: l.reduce((a, g) => a + g.bytes, 0) });
/** Per keer op het scherm; de rest komt vanzelf als deze beantwoord zijn. */
const LAAT_ZIEN = 200;
export async function voorstel(user: number, houd: number[] = []) {
  if (!kanRegels()) return { groepen: [], aantal: 0, bytes: 0, scheelt: 0 };
  const alle = await groepen(user, "voorstel", houd), perGb = { archief: scheeltPerGb(false), diep: scheeltPerGb(true) };
  bewaarStand(user, alle);
  return { groepen: alle.slice(0, LAAT_ZIEN).map((g) => ({ ...g, scheelt: perGb[g.wijze] === null ? null : (perGb[g.wijze]! * g.bytes) / 1e9 })), ...som(alle) };
}
function bewaarStand(user: number, l: Groep[], nu = Date.now()) {
  if (!runtime.isLeader() || runtime.featuresBlocked()) return; const s = som(l);
  db.prepare("INSERT INTO archief_stand (user_id, op, aantal, bytes) VALUES (?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET op = excluded.op, aantal = excluded.aantal, bytes = excluded.bytes").run(user, nu, s.aantal, s.bytes);
}
/** Wat iemand vindt van het voorstel: `ja` gaat naar het archief, `nee` blijft een jaar staan. Alleen wat nu nog in het voorstel zit telt. */
export async function antwoord(user: number, ja: string[], nee: string[], houd: number[] = []) {
  eis(); if (ja.length) eisArchief();
  const nu = Date.now(), alle = await groepen(user, "voorstel", houd, nu), per = new Map(alle.map((g) => [g.sleutel, g])), mee = ja.map((k) => per.get(k)).filter((g): g is Groep => !!g), weg = nee.map((k) => per.get(k)).filter((g): g is Groep => !!g && !mee.includes(g));
  const over = db.prepare("INSERT INTO archief_nee (file_id, user_id, tot) VALUES (?,?,?) ON CONFLICT(file_id) DO UPDATE SET tot = excluded.tot"), laat = (await Promise.all(weg.map((g) => dingen(user, g, "voorstel", houd, nu)))).flat();
  db.transaction(() => { for (const id of laat) over.run(id, user, nu + OVERSLAAN); })();
  const uit = await archief(user, mee, "voorstel", houd, nu);
  bewaarStand(user, alle.filter((g) => !mee.includes(g) && !weg.includes(g)), nu);
  return { ...uit, overgeslagen: laat.length };
}
async function archief(user: number, l: Groep[], hoe: "voorstel" | "vanzelf", houd: number[], nu: number) {
  const ids: number[] = []; let aantal = 0, bytes = 0;
  for (const wijze of ["archief", "diep"] as const) {
    const deze = (await Promise.all(l.filter((g) => g.wijze === wijze).map((g) => dingen(user, g, hoe, houd, nu)))).flat(); if (!deze.length) continue;
    const r = await archiveer(user, deze, wijze, { houd, door: hoe === "voorstel" ? "voorstel" : "regel" }); ids.push(...deze); aantal += r.aantal; bytes += r.bytes;
  }
  return { aantal, bytes, ids };
}

/** Wat er klaarlag bij de laatste ronde, voor "Wat moet er nog" en het scherm. Pas de moeite vanaf 100 MB. */
export function ligtKlaar(user: number): { aantal: number; bytes: number } | null {
  if (!kanRegels()) return null;
  const s = db.prepare("SELECT aantal, bytes FROM archief_stand WHERE user_id = ?").get(user) as { aantal: number; bytes: number } | undefined;
  return s && s.bytes >= 1e8 ? s : null;
}
/** Eén keer per dag voor iedereen: doen wat vanzelf mag, en kijken wat er voor te stellen is. */
export async function regelRonde(nu = Date.now()) {
  if (!runtime.isLeader() || blocked() || !kanRegels()) return;
  db.prepare("DELETE FROM archief_nee WHERE tot < ?").run(nu);
  db.prepare("DELETE FROM offline_houd WHERE sessie NOT IN (SELECT id FROM auth_sessions WHERE revoked = 0 AND expires > ?)").run(nu);
  const op = db.prepare("SELECT op FROM archief_stand WHERE user_id = ?").pluck();
  for (const { id } of listUsers()) {
    if (!runtime.isLeader()) return; if (!doetMee(id) || nu - ((op.get(id) as number | undefined) ?? 0) < 20 * 36e5) continue;
    try { await archief(id, await groepen(id, "vanzelf", [], nu), "vanzelf", [], nu); bewaarStand(id, await groepen(id, "voorstel", [], nu), nu); } catch (e) { console.error("regels voor het archief:", (e as Error).message); }
  }
}
/** Wat er op dit toestel offline bewaard wordt (web/features/offline.js). */
export function zetOffline(user: number, sessie: string, ids: number[]) {
  eis(); const zet = db.prepare("INSERT OR IGNORE INTO offline_houd (sessie, file_id, user_id) VALUES (?,?,?)");
  db.transaction(() => { db.prepare("DELETE FROM offline_houd WHERE sessie = ?").run(sessie); for (const id of ids) zet.run(sessie, id, user); })();
}
