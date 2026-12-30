/**
 * Zoeken in alles: één vraag aan alle onderdelen tegelijk.
 *
 * Elk onderdeel is een zoekbron met een eigen SQL-vraag. Een bron geeft alleen terug wat deze gebruiker ook zelf kan openen:
 * eigen spullen, plus wat een ander deelt en wat is aangenomen. Een nieuw onderdeel meldt zich aan met
 * zoekbron(); geeft het bij een resultaat `naar` mee (een schermadres als "#notities/12"), dan opent het zoekscherm dat vanzelf.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { db } from "./db.js";
import { ernaast } from "./leesdraad.js";
import { requireAuth, uid } from "./auth.js";
import { integer, object, string } from "./apiContract.js";
import { getUser } from "./users.js";
import { mijnPostvakken } from "./postvakken/toegang.js";
import { sharedWith } from "./bestanden/delen.js";
import { herkendeTekst, NAAM_OF_TEKST } from "./bestanden/scannen.js";
import { pathOf } from "./bestanden/store.js";
import { parseDay } from "./taken/store.js";
import { ftsQuery } from "./mail/routes.js";
import { eindVan, expand, type EventRow } from "./calendar/recurrence.js";
import { IN_BIJLAGE } from "./documenttekst.js";
import { magApp } from "./rechten/stand.js";
import { taalVan } from "./taal/index.js";
import { plat } from "./plat.js";
import { kijker, wijzersMee, zetKlaar, zoekWijzer, type Kijker } from "./wegwijzer/index.js";
import { vertaalBericht } from "./taal/berichten.js";
import { kaartTekst } from "./contacten/kaart.js";
import { contactAccessSql } from "./contacten/boeken.js";
import { notitiesOverBinnen } from "./betekenis/index.js";
import { inOmgevingSql, metOmgeving, omgevingen, plekVan } from "./omgevingen/index.js";
import { GESPREK, mailHierSql } from "./omgevingen/gesprek.js";
import { inZaak } from "./omgevingen/zaken.js";
import { fotosVoor } from "./photos/plaatsen.js";
import { view } from "./bestanden/stuur.js";
import type { FileRow } from "./bestanden/basis.js";
import { calendarAccessSql, notitieAccessSql, photoAccessSql, takenAccessSql } from "./delen/toegang.js";

export interface Zoekresultaat { id: number | string; titel: string; sub?: string; datum?: number | null; icoon?: string; naar?: string; [extra: string]: unknown }
export interface Gevonden { totaal: number; items: Zoekresultaat[]; voorop?: boolean }
export interface Zoekbron {
  soort: string; titel: string; icoon: string;
  /** Hoort bij je bedrijf: niet te zien in een andere omgeving. */
  zakelijk?: boolean;
  /** woorden = al door plat() gehaald; elk woord moet voorkomen. totaal telt alles, items is alleen de gevraagde bladzijde. */
  zoek: (me: number, woorden: string[], aantal: number, vanaf: number, k: Kijker) => Gevonden | Promise<Gevonden>;
}

export { plat };
/** Een telefoonnummer zonder streepjes, haakjes en punten; elk ander woord blijft zoals het is. */
const kaalNummer = (w: string) => (/^[\d+()./-]{5,}$/.test(w) ? w.replace(/[^\d+]/g, "") || w : w);
db.function("kaalnummer", { deterministic: true }, (s) => kaalNummer(String(s)));
/** De tekst van elke kaart die iemand kan zien. Er kan een foto op staan: een kaart lezen we pas opnieuw als hij veranderde, niet bij elke letter die je typt. */
const kaarten = new Map<string, { op: string; tekst: string }>();
db.function("kaarttekst", (id) => kaarten.get(String(id))?.tekst ?? "");
export async function leesKaarten(me: number) {
  if (kaarten.size > 50_000) kaarten.clear();
  const nieuw = new Map((db.prepare(`SELECT id, revision, updated FROM contacts c WHERE ${contactAccessSql("c")}`).all(me, me) as { id: string; revision: number; updated: number }[])
    .map((c) => [c.id, `${c.revision} ${c.updated}`] as const).filter(([id, op]) => kaarten.get(id)?.op !== op)), ids = [...nieuw.keys()];
  for (let i = 0; i < ids.length; i += 200)
    for (const [id, vcard] of await ernaast("SELECT id, vcard FROM contacts WHERE id IN (SELECT value FROM json_each(?))").raw<[string, string]>().all(JSON.stringify(ids.slice(i, i + 200)))) kaarten.set(id, { op: nieuw.get(id)!, tekst: plat(kaartTekst(vcard)) });
}

/** Voor de mail zoekt SQLite zelf (FTS); welke bijlage het was, zoeken we er per bericht bij. */
export function bijlageBij(bericht: number, woorden: string[]): { naam: string; tekst: string } | null {
  const fts = ftsQuery(woorden.join(" ")); if (!fts) return null;
  return (db.prepare("SELECT naam, text AS tekst FROM bijlage_tekst b WHERE message_id = ? AND EXISTS (SELECT 1 FROM bijlage_tekst_fts WHERE rowid = b.id AND bijlage_tekst_fts MATCH ?) LIMIT 1").get(bericht, fts) as { naam: string; tekst: string } | undefined) ?? null;
}
/** De regel waar een van de woorden in staat. */
const regelMet = (tekst: string, woorden: string[]) => tekst.split("\n").find((r) => woorden.some((w) => plat(r).includes(w)))?.trim();

/** Een app die voor iemand uit staat (src/rechten), doorzoekt hij ook niet. Wat hier niet staat, bewaakt zichzelf. */
const VAN_APP: Record<string, string> = { contacten: "contacten", mail: "mail", agenda: "agenda", taken: "taken", notities: "notities", bestanden: "bestanden", elders: "bestanden", albums: "fotos", fotos: "fotos" };
const magZoeken = (me: number, soort: string) => !VAN_APP[soort] || magApp(me, VAN_APP[soort]);
const bronnen: Zoekbron[] = [], EIGEN_TITEL = new Set(["(geen onderwerp)", "Notitie zonder titel"]);
export function zoekbron(bron: Zoekbron) {
  const at = bronnen.findIndex((b) => b.soort === bron.soort);
  if (at >= 0) bronnen[at] = bron; else bronnen.push(bron);
}

/** Wat er te doorzoeken valt, zonder de schermen van de app zelf. */
export const zoeksoorten = () => bronnen.filter((b) => b.soort !== "instellingen").map(({ soort, titel }) => ({ soort, titel }));
/** Eén onderdeel doorzoeken (voor de assistent). Een onderdeel dat hapert geeft niets terug. */
export async function zoekIn(soort: string, me: number, woorden: string[], aantal: number, omgeving?: number): Promise<Gevonden> {
  if (!magZoeken(me, soort)) return { totaal: 0, items: [] };
  try { return await inZaak(me, omgeving, () => bronnen.find((b) => b.soort === soort)?.zoek(me, woorden, aantal, 0, kijker(me, { omgeving }))) ?? { totaal: 0, items: [] }; }
  catch (e) { console.error(`zoeken in ${soort}:`, (e as Error).message); return { totaal: 0, items: [] }; }
}

/** Zelfde voorwaarde voor elk woord. In `sql` staat per ? hetzelfde woord. */
export const perWoord = (sql: string, woorden: string[]) => ({ sql: woorden.map(() => `(${sql})`).join(" AND ") || "1", params: woorden.flatMap((w) => Array(sql.split("?").length - 1).fill(w) as string[]) });
/** Voor een SELECT op contacts c: in welk adresboek, 0 = je eigen contacten. */
export const IN_BOEK = "COALESCE((SELECT boek_id FROM contact_boek WHERE contact_id = c.id), 0)";
/** Je eigen foto's staan zelf ergens; andermans foto hoort waar het album hoort waarin je hem ziet. */
export const fotoHier = (me: number, omgeving?: number) => (inOmgevingSql(me, omgeving, "foto", "p.id") === "1" ? "1"
  : `CASE WHEN p.user_id = ${Number(me)} THEN ${inOmgevingSql(me, omgeving, "foto", "p.id")} ELSE EXISTS (SELECT 1 FROM album_photos ap JOIN albums a ON a.id = ap.album_id WHERE ap.photo_id = p.id AND ${inOmgevingSql(me, omgeving, "album", "a.id", "a.user_id")}) END`);
const plek = (r: { omgeving?: number }) => (r.omgeving ? { omgeving: r.omgeving } : {});
/** Eén bladzijde en hoeveel het er samen zijn. Naast de cloud (leesdraad.ts): zoeken in tekst leest alles wat iemand heeft. */
export async function bladzijde(kolommen: string, van: string, params: unknown[], volgorde: string, aantal: number, vanaf: number) {
  const rijen = await ernaast<any>(`SELECT ${kolommen} ${van} ORDER BY ${volgorde} LIMIT ? OFFSET ?`).all(...params, aantal, vanaf);
  return { rijen, totaal: rijen.length < aantal && (rijen.length || !vanaf) ? vanaf + rijen.length : (await ernaast(`SELECT COUNT(*) ${van}`).pluck<number>().get(...params))! };
}

zoekbron({ soort: "contacten", titel: "Contacten", icoon: "contacten", async zoek(me, woorden, aantal, vanaf, k) {
  // Alles op de kaart telt mee: elk nummer en mailadres, adres, bedrijf, groep en notitie.
  await leesKaarten(me); const w = perWoord("instr(kaarttekst(c.id), ?) OR instr(kaarttekst(c.id), kaalnummer(?))", woorden), kaart = db.prepare("SELECT vcard FROM contacts WHERE id = ?").pluck();
  // Niet met `bladzijde`: kaarttekst is een eigen functie, en die kent de leesdraad niet. De kaarten zelf zijn dan al gelezen.
  const van = `FROM contacts c WHERE ${contactAccessSql("c")} AND ${inOmgevingSql(me, k.omgeving, "adresboek", IN_BOEK, "c.user_id")} AND ${w.sql}`, params = [me, me, ...w.params];
  const r = { totaal: db.prepare(`SELECT COUNT(*) ${van}`).pluck().get(...params) as number,
    rijen: db.prepare(`SELECT id, name, email, phone${metOmgeving(me, "adresboek", IN_BOEK, "c.user_id")} ${van} ORDER BY name COLLATE NOCASE, id LIMIT ? OFFSET ?`).all(...params, aantal, vanaf) as any[] };
  return { totaal: r.totaal, items: r.rijen.map((c) => {
    const sub = [c.email, c.phone].filter(Boolean).join(" · "), buiten = woorden.find((x) => !plat(`${c.name} ${sub}`).includes(x)), regel = buiten && kaartTekst(String(kaart.get(c.id))).split("\n").find((l) => plat(l).includes(buiten) || plat(l).includes(kaalNummer(buiten)));
    return { id: c.id, titel: c.name, sub, ...plek(c), ...(regel ? { tekst: regel.slice(0, 160) } : {}) };
  }) };
} });

zoekbron({ soort: "mail", titel: "Mail", icoon: "mail", async zoek(me, woorden, aantal, vanaf, k) {
  const fts = ftsQuery(woorden.join(" "));
  if (!fts) return { totaal: 0, items: [] };
  // Kiezen en tellen gaat uit de index; alleen van wat op het scherm komt, lezen we het bericht. Anders leest elk zoekwoord alle mail waar het in staat.
  const keuze = await bladzijde("id",
    `FROM messages INDEXED BY messages_tellen WHERE user_id IN (${mijnPostvakken(me).join(",")}) AND ${mailHierSql(me, k.omgeving, mijnPostvakken(me))} AND folder NOT IN ('trash','spam') AND (id IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?) OR id IN (${IN_BIJLAGE}))`, [fts, fts], "date DESC, id DESC", aantal, vanaf);
  const nrs = JSON.stringify(keuze.rijen.map((x) => x.id)), IN = "(SELECT value FROM json_each(?))";
  const rijen = await ernaast<any>(`SELECT id, user_id, subject, from_name, from_addr, to_addrs, folder, snippet, date, is_read${metOmgeving(me, "gesprek", GESPREK, "messages.user_id")}
    FROM messages WHERE id IN ${IN} ORDER BY date DESC, id DESC`).all(nrs);
  const bij = new Map((await ernaast<{ id: number; naam: string; tekst: string }>(`SELECT message_id AS id, naam, text AS tekst FROM bijlage_tekst WHERE message_id IN ${IN} AND id IN (SELECT rowid FROM bijlage_tekst_fts WHERE bijlage_tekst_fts MATCH ?) ORDER BY id DESC`).all(nrs, fts)).map((b) => [b.id, b]));
  const inBijlage = (id: number) => { const b = bij.get(id); return b && `${vertaalBericht(k.taal, "Bijlage", { los: true })} ${[b.naam, regelMet(b.tekst, woorden)?.slice(0, 120)].filter(Boolean).join(": ")}`; };
  const aan = (m: any) => (JSON.parse(m.to_addrs || "[]") as { name: string; address: string }[]).map((a) => a.name || a.address).join(", ");
  return { totaal: keuze.totaal, items: rijen.map((m) => ({ ...plek(m), id: m.id, titel: m.subject || "(geen onderwerp)", sub: [m.folder === "sent" ? `Aan ${aan(m)}` : m.from_name || m.from_addr || "", m.user_id === me ? "" : getUser(m.user_id)?.name].filter(Boolean).join(" · "), tekst: inBijlage(m.id) ?? m.snippet ?? "", datum: m.date })) };
} });

// Een herhaling uitrekenen kost tijd: eerst een korte periode, en niet voor meer dan zoveel reeksen tegelijk.
const MAX_REEKSEN = 100;
zoekbron({ soort: "agenda", titel: "Agenda", icoon: "agenda", async zoek(me, woorden, aantal, vanaf, k) {
  const w = perWoord("instr(plat(e.title || ' ' || COALESCE(e.location,'') || ' ' || COALESCE(e.description,'')), ?)", woorden), nu = Date.now();
  const rijen = await ernaast<EventRow & { agenda: string; van: number; omgeving?: number }>(`SELECT e.*, c.name AS agenda, c.user_id AS van${metOmgeving(me, "agenda", "c.id", "c.user_id")} FROM events e JOIN calendars c ON c.id = e.calendar_id WHERE ${calendarAccessSql("e")} AND ${inOmgevingSql(me, k.omgeving, "agenda", "c.id", "c.user_id")} AND ${w.sql} ORDER BY e.start DESC, e.id`).all(me, me, ...w.params);
  // Van een herhaling tonen we de eerstvolgende keer; is de reeks afgelopen, dan de eerste.
  let reeksen = 0;
  const wanneer = rijen.map((e) => {
    let keer: number | undefined;
    if (e.rrule && ++reeksen <= MAX_REEKSEN) try { keer = (expand(e, nu, nu + 32 * 864e5)[0] ?? expand(e, nu, nu + 400 * 864e5)[0])?.occurrence_start; } catch { /* een vreemde herhaling uit een import: dan de eerste keer */ }
    const datum = keer ?? e.start;
    return { e, datum, komt: datum + (eindVan(e) - e.start) > nu };
  });
  // Eerst wat nog komt (dichtstbij bovenaan), dan wat geweest is (laatste bovenaan).
  wanneer.sort((a, b) => Number(b.komt) - Number(a.komt) || (a.komt ? a.datum - b.datum : b.datum - a.datum));
  return { totaal: rijen.length, items: wanneer.slice(vanaf, vanaf + aantal).map(({ e, datum }) => ({ ...plek(e), id: e.id, titel: e.title, sub: [e.location, e.van === me ? "" : e.agenda].filter(Boolean).join(" · "), datum, heleDag: !!e.all_day, herhaalt: !!e.rrule })) };
} });

zoekbron({ soort: "taken", titel: "Taken", icoon: "taken", async zoek(me, woorden, aantal, vanaf, k) {
  const w = perWoord("instr(plat(t.title || ' ' || t.note || ' ' || COALESCE(l.name,'')), ?)", woorden);
  // Eerst wat nog open staat, op datum; daarna wat klaar is, het laatste bovenaan.
  const r = await bladzijde(`t.id, t.title, t.due, t.done_at, l.name AS lijst${metOmgeving(me, "takenlijst", "COALESCE(t.list_id, 0)", "t.user_id")}`, `FROM tasks t LEFT JOIN task_lists l ON l.id = t.list_id AND l.user_id = t.user_id WHERE ${takenAccessSql("t")} AND t.deleted_at IS NULL AND ${inOmgevingSql(me, k.omgeving, "takenlijst", "COALESCE(t.list_id, 0)", "t.user_id")} AND ${w.sql}`,
    [me, me, ...w.params], "t.done_at IS NOT NULL, t.done_at DESC, t.due IS NULL, t.due, t.id DESC", aantal, vanaf);
  return { totaal: r.totaal, items: r.rijen.map((t) => ({ ...plek(t), id: t.id, titel: t.title, sub: [t.done_at ? "klaar" : "", t.lijst].filter(Boolean).join(" · "), datum: t.due ? parseDay(t.due) + 12 * 36e5 : null, naar: `#taken/${t.id}` })) };
} });

zoekbron({ soort: "notities", titel: "Notities", icoon: "notitie", async zoek(me, woorden, aantal, vanaf, k) {
  const w = perWoord("instr(plat(title || ' ' || body), ?)", woorden);
  const om = metOmgeving(me, "notitie", "n.id", "n.user_id"), hier = inOmgevingSql(me, k.omgeving, "notitie", "n.id", "n.user_id");
  const r = await bladzijde(`id, title, updated, substr(body, 1, 300) AS begin${om}`, `FROM user_notes n WHERE ${notitieAccessSql("n")} AND ${hier} AND deleted_at IS NULL AND ${w.sql}`, [me, me, ...w.params], "updated DESC, id DESC", aantal, vanaf);
  // Daarna wat er in andere woorden over gaat, en niet al bij de woorden stond.
  const over = k.notities?.length ? await ernaast<any>(`SELECT id, title, updated, substr(body, 1, 300) AS begin${om} FROM user_notes n JOIN (SELECT key AS plek, value AS nr FROM json_each(?)) j ON j.nr = n.id WHERE ${notitieAccessSql("n")} AND ${hier} AND deleted_at IS NULL AND NOT (${w.sql}) ORDER BY j.plek`).all(JSON.stringify(k.notities), me, me, ...w.params) as any[] : [];
  const vrij = aantal - r.rijen.length, bij = vrij > 0 ? over.slice(Math.max(0, vanaf - r.totaal), Math.max(0, vanaf - r.totaal) + vrij) : [];
  return { totaal: r.totaal + over.length, items: [...r.rijen, ...bij].map((n) => { const begin = n.begin.replace(/\s+/g, " ").trim(); return { ...plek(n), id: n.id, titel: n.title || begin.slice(0, 80) || "Notitie zonder titel", tekst: n.title ? begin.slice(0, 160) : "", datum: n.updated, naar: `#notities/${n.id}` }; }) };
} });

/** Alles in mappen en bestanden die een ander met deze gebruiker deelt; de prullenbak van de eigenaar telt niet mee. */
const BESTANDEN = `WITH RECURSIVE gedeeld(id) AS (SELECT value FROM json_each(?) UNION SELECT f.id FROM files f JOIN gedeeld g ON f.parent_id = g.id WHERE f.deleted_at IS NULL)`;
zoekbron({ soort: "bestanden", titel: "Bestanden", icoon: "map", async zoek(me, woorden, aantal, vanaf, k) {
  const gedeeldMet = sharedWith(me, "accepted"), wortels = gedeeldMet.map((f) => f.id), hier = omgevingen(me).find((o) => o.id === k.omgeving)?.id, plekken = omgevingen(me).length > 1, w = perWoord(NAAM_OF_TEKST, woorden);
  const van = `FROM files WHERE deleted_at IS NULL AND ${hier ? "id IN (SELECT id FROM gedeeld)" : "(user_id = ? OR id IN (SELECT id FROM gedeeld))"} AND ${w.sql}`;
  // In een omgeving: alles onder de mappen (en losse bestanden) die daar horen, van jezelf en van een ander.
  const mijn = hier ? db.prepare(`SELECT id FROM files WHERE user_id = ? AND parent_id IS NULL AND deleted_at IS NULL AND ${inOmgevingSql(me, hier, "bestand", "files.id", "files.user_id")}`).pluck().all(me) as number[] : [];
  const params = hier ? [JSON.stringify([...mijn, ...gedeeldMet.filter((f) => plekVan(me, "bestand", f.id, f.user_id)?.id === hier).map((f) => f.id)]), ...w.params] : [JSON.stringify(wortels), me, ...w.params];
  const rijen = await ernaast<FileRow>(`${BESTANDEN} SELECT * ${van} ORDER BY is_folder DESC, updated DESC, id DESC LIMIT ? OFFSET ?`).all(...params, aantal, vanaf);
  const totaal = (await ernaast(`${BESTANDEN} SELECT COUNT(*) ${van}`).pluck<number>().get(...params))!;
  return { totaal, items: rijen.map((f) => {
    const pad = pathOf(db, f.parent_id), eigen = f.user_id === me, wortel = eigen ? -1 : pad.findIndex((p) => wortels.includes(p.id));
    // Wat boven de gedeelde map zit, gaat een ander niets aan.
    const zichtbaar = eigen ? pad : wortel < 0 ? [] : pad.slice(wortel);
    const plek = zichtbaar.map((p) => p.name).join(" / ");
    const los = !eigen && !zichtbaar.length;
    // Een scan die op zijn inhoud is gevonden: laat de regel zien waar het woord in staat.
    const buiten = f.is_folder ? undefined : woorden.find((x) => !plat(f.name).includes(x));
    const regel = buiten && herkendeTekst(f.id).split("\n").find((r) => plat(r).includes(buiten));
    const boven = zichtbaar[0]?.id ?? f.id;
    return { ...view(f), ...(plekken ? { omgeving: plekVan(me, "bestand", boven, f.user_id)?.id } : {}), map: zichtbaar.at(-1)?.id ?? null, id: f.id, titel: f.name, gedeeld: !eigen, los, sub: [plek ? `in ${plek}` : "", eigen ? "" : `van ${getUser(f.user_id)?.name ?? ""}`].filter(Boolean).join(" · "), ...(regel ? { tekst: regel.trim().slice(0, 160) } : {}), datum: f.is_folder ? null : f.updated };
  }) };
} });

zoekbron({ soort: "albums", titel: "Albums", icoon: "foto", async zoek(me, woorden, aantal, vanaf, k) {
  const w = perWoord("instr(plat(a.name), ?)", woorden);
  const r = await bladzijde(`a.id, a.name, a.user_id, (SELECT COUNT(*) FROM album_photos ap JOIN photos p ON p.id = ap.photo_id WHERE ap.album_id = a.id AND p.deleted_at IS NULL) AS n,
    (SELECT p.id FROM album_photos ap JOIN photos p ON p.id = ap.photo_id WHERE ap.album_id = a.id AND p.deleted_at IS NULL AND p.thumb_path IS NOT NULL ORDER BY p.taken_at DESC LIMIT 1) AS beeld${metOmgeving(me, "album", "a.id", "a.user_id")}`,
  `FROM albums a WHERE ${inOmgevingSql(me, k.omgeving, "album", "a.id", "a.user_id")} AND (a.user_id = ? OR EXISTS (SELECT 1 FROM resource_shares s WHERE s.kind='album' AND s.resource_id=a.id AND s.member_id = ? AND s.status='accepted')) AND ${w.sql}`, [me, me, ...w.params], "a.name COLLATE NOCASE, a.id", aantal, vanaf);
  return { totaal: r.totaal, items: r.rijen.map((a) => ({ ...plek(a), id: a.id, titel: a.name, beeld: a.beeld, naar: `#fotos/album/${a.id}`,
    sub: [vertaalBericht(k.taal, a.n === 1 ? "1 foto" : `${a.n} foto's`, { los: true }), a.user_id === me ? "" : getUser(a.user_id)?.name].filter(Boolean).join(" · ") })) };
} });

/** Naam, beschrijving en camera; tags en herkende tekst; de naam van een persoon (alleen je eigen gezichten) of van een album. Voor een SELECT op photos p. */
export const fotoWoorden = (me: number, woorden: string[]) => perWoord(`instr(plat(COALESCE(p.filename,'') || ' ' || COALESCE(p.description,'') || ' ' || COALESCE(p.camera,'')), ?)
    OR p.id IN (SELECT photo_id FROM photo_tags WHERE instr(plat(tag), ?))
    OR p.id IN (SELECT photo_id FROM photo_text WHERE instr(plat(text), ?))
    OR p.id IN (SELECT f.photo_id FROM faces f JOIN face_people pe ON pe.id = f.person_id WHERE pe.user_id = :me AND f.user_id = :me AND instr(plat(pe.name), ?))
    OR p.id IN (SELECT ap.photo_id FROM album_photos ap JOIN albums a ON a.id = ap.album_id WHERE instr(plat(a.name), ?) AND (a.user_id = :me OR EXISTS (
      SELECT 1 FROM resource_shares s WHERE s.kind='album' AND s.resource_id=a.id AND s.member_id = :me AND s.status='accepted')))`.replaceAll(":me", String(Number(me))), woorden);
zoekbron({ soort: "fotos", titel: "Foto's", icoon: "foto", async zoek(me, woorden, aantal, vanaf, k) {
  const w = fotoWoorden(me, woorden);
  const r = await bladzijde("p.id, p.filename, p.mime, p.taken_at, p.camera, p.description, p.is_video, p.is_favorite, (p.thumb_path IS NOT NULL) AS has_thumb",
    `FROM photos p WHERE p.deleted_at IS NULL AND ${fotoHier(me, k.omgeving)} AND ${photoAccessSql("p")} AND ((${w.sql}) OR p.id IN (SELECT value FROM json_each(?)))`, [me, me, me, ...w.params, JSON.stringify(k.fotos ?? [])], "p.taken_at DESC, p.id DESC", aantal, vanaf);
  return { totaal: r.totaal, items: r.rijen.map((p) => ({ ...p, titel: p.description || p.filename, datum: p.taken_at })) };
} });

// Elk scherm en elke instelling (src/wegwijzer). Past de naam goed, dan staan ze bovenaan; anders na je eigen gegevens.
zoekbron({ soort: "instellingen", titel: "In de app", icoon: "weergave", zoek(_me, woorden, aantal, vanaf, k) {
  const raak = zoekWijzer(woorden.join(" "), k, true);
  return { totaal: raak.length, voorop: (raak[0]?.punten ?? 0) >= 3.5, items: raak.slice(vanaf, vanaf + aantal).map(({ w }, i) => ({
    id: vanaf + i, titel: w.titel, sub: w.pad.join(" › "), tekst: w.uitleg.slice(0, 160), naar: w.naar, plek: w.plek, alleen: w.als.includes("app") && !k.app ? "app" : undefined, ...(w.soort === "hulp" ? { icoon: "vraag" } : {}),
  })) };
} });

export function zoekRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  const inApp = (req: FastifyRequest) => / EigenCloudApp\//.test(req.headers["user-agent"] ?? "");
  /** Alle schermen en instellingen in één keer, om ook zonder verbinding te kunnen vinden (web/sw-zoeken.js). */
  app.get("/api/zoeken/wijzer", async (req) => (await zetKlaar(), wijzersMee(kijker(uid(req), { taal: taalVan(req), app: inApp(req) }))));
  /** Zonder soort: van elk onderdeel de eerste paar. Met soort: één bladzijde van dat onderdeel. */
  app.get<{ Querystring: { q: string; soort?: string; aantal?: number; vanaf?: number; omgeving?: number } }>("/api/zoeken", {
    schema: { querystring: object({ q: string(200), soort: string(40), aantal: integer(1, 60), vanaf: integer(0, 100_000), omgeving: integer(0) }, ["q"]) },
  }, async (req, reply) => {
    const me = uid(req), { soort: alleen, aantal = 6, vanaf = 0 } = req.query, taal = taalVan(req), hier = omgevingen(me).find((o) => o.id === req.query.omgeving), k = kijker(me, { taal, omgeving: hier?.id, app: inApp(req) }), zeg = (s: string) => vertaalBericht(taal, s, { los: true });
    if (alleen && !bronnen.some((b) => b.soort === alleen)) return reply.code(400).send({ error: "Dit onderdeel kan niet worden doorzocht" });
    // Alleen wat de cloud er zelf bij zette; een titel of naam van jou blijft wat hij is.
    const inTaal = (r: Gevonden) => ({ ...r, items: r.items.map((i) => ({ ...i, titel: EIGEN_TITEL.has(i.titel) ? zeg(i.titel) : i.titel, ...(i.sub ? { sub: i.sub.replace(/^klaar(?= ·|$)|^Aan (?=\S)/, (x) => zeg(x)) } : {}) })) });
    // Leestekens los (en aanhalingstekens) zijn geen zoekwoord.
    const woorden = [...new Set(plat(req.query.q).split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)))].slice(0, 10);
    if (woorden.join("").length < 2) return { groepen: [] };
    await zetKlaar(); // net gestart: de lijst met schermen in stappen maken, dan staat de rest niet stil
    // Het zoekmodel voor foto's moet soms eerst laden. In de lijst met alles wachten we daar niet op: het scherm vraagt de foto's dan apart.
    let fotosVolgen = false;
    if ((!alleen || alleen === "fotos") && magZoeken(me, "fotos")) {
      const raak = fotosVoor(me, req.query.q);
      k.fotos = alleen ? await raak : await Promise.race([raak, new Promise<undefined>((klaar) => { setTimeout(klaar, 600, undefined).unref(); })]);
      fotosVolgen = !k.fotos;
    }
    if ((!alleen || alleen === "notities") && magZoeken(me, "notities")) k.notities = await notitiesOverBinnen(me, req.query.q, alleen ? 4000 : 600);
    const groepen: (Gevonden & { soort: string; titel: string; icoon: string; fout?: boolean })[] = [];
    for (const { soort, titel, icoon, zoek } of bronnen.filter((b) => magZoeken(me, b.soort) && (!alleen || b.soort === alleen) && !(b.zakelijk && hier && hier.soort !== "bedrijf"))) {
      if (groepen.length) await new Promise((r) => setImmediate(r)); // tussen twee onderdelen mag een ander even voor
      try { groepen.push({ soort, titel: zeg(titel), icoon, ...inTaal(await inZaak(me, hier?.id, () => zoek(me, woorden, aantal, alleen ? vanaf : 0, k))) }); }
      // Eén onderdeel dat hapert mag de rest niet tegenhouden, maar het moet wel te zien zijn.
      catch (e) { console.error(`zoeken in ${soort}:`, (e as Error).message); groepen.push({ soort, titel: zeg(titel), icoon, totaal: 0, items: [], fout: true }); }
    }
    return { groepen: groepen.sort((a, b) => Number(!!b.voorop) - Number(!!a.voorop)).map((g) => ({ ...g, voorop: undefined })), ...(fotosVolgen ? { fotosVolgen } : {}) };
  });
}
