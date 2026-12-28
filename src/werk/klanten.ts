/**
 * Klanten, met per klant een dossier: alle mail, afspraken, taken, notities, bestanden en contactmomenten bij elkaar.
 *
 * Er wordt niets gekopieerd. Mail en afspraken horen bij een klant door zijn mailadres (of heel zijn domein), een afspraak ook
 * als de naam van de klant in de titel staat. Alleen wat je zelf aan een klant hangt, staat in klant_koppelingen.
 */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { db } from "../db.js";
import { runtime } from "../cluster/runtime.js";
import { expand, type EventRow } from "../calendar/recurrence.js";
import { detailsVan } from "../contacten/kaart.js";
import { priveAgendas, zetPlek } from "../omgevingen/index.js";
import { mijnPostvakken } from "../postvakken/toegang.js";
import { childByName, createFolder } from "../bestanden/store.js";
import { onderdeelAan } from "../gebruik/index.js";
import { registreerSoort, meld } from "../meldingen/index.js";
import { ernaast } from "../leesdraad.js";
import { inEenKeer } from "../momentopname.js";
import { standVan } from "../stand.js";
import { hier, meerZaken, openZaak, verhuisKlant, zaakVan, zaken, zetZaak } from "../omgevingen/zaken.js";
import { getUser, listUsers } from "../users.js";
import { plat, zoekbron } from "../zoeken.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { blocked, fail, werkSetup, OPEN_UREN } from "./basis.js";
import { getFile } from "../bestanden/basis.js";
import { wisKlantpagina } from "../klantpagina/opslag.js";
import { calendarAccessSql, notitieAccessSql, takenAccessSql } from "../delen/toegang.js";

const DAG = 864e5;
export const MAX_KLANTEN = 5000;
export const STATUS = ["nieuw", "actief", "archief"] as const;
const CONTACT = ["bellen", "bezoek", "bericht", "anders"] as const;
const KOPPEL = ["taak", "notitie", "agenda"] as const;
type Koppel = (typeof KOPPEL)[number];

export interface KlantRij {
  id: string; user_id: number; naam: string; soort: string; status: (typeof STATUS)[number]; adressen: string; telefoon: string; plaats: string; kvk: string; btw: string;
  nummer: string; tarief: number | null; notitie: string; map_id: number | null; contact_dagen: number | null; gemaakt: number; gewijzigd: number;
}
export interface ProjectRij { id: string; user_id: number; klant_id: string; naam: string; budget: number | null; tarief: number | null; klaar: number | null; gemaakt: number }

/** Bij deze aanbieders heeft iedereen een adres: een heel domein is dan geen klant. */
export const VOOR_IEDEREEN = new Set("gmail.com,googlemail.com,outlook.com,outlook.nl,hotmail.com,hotmail.nl,live.com,live.nl,msn.com,icloud.com,me.com,mac.com,yahoo.com,yahoo.nl,proton.me,protonmail.com,gmx.com,gmx.net,kpnmail.nl,kpnplanet.nl,planet.nl,hetnet.nl,home.nl,ziggo.nl,ziggomail.com,xs4all.nl,casema.nl,chello.nl,upcmail.nl,quicknet.nl,telfort.nl,tele2.nl,solcon.nl,zeelandnet.nl,online.nl,caiway.nl,freedom.nl".split(","));
const domeinVan = (adres: string) => adres.slice(adres.lastIndexOf("@") + 1);
export function schoneAdressen(invoer: string[]): string[] {
  const uit = new Set<string>();
  for (const ruw of invoer) {
    const a = ruw.trim().toLowerCase(); if (!a) continue;
    const [, domein, ...meer] = a.split("@");
    if (meer.length || /[\s<>",;]/.test(a) || !domein?.includes(".") || domein.split(".").some((d) => !d)) throw fail(400, `${ruw.trim()} is geen mailadres. Voor een heel bedrijf schrijf je @bedrijf.nl.`);
    if (a.startsWith("@") && VOOR_IEDEREEN.has(a.slice(1))) throw fail(400, `Bij ${a} heeft iedereen een adres. Vul het hele mailadres van je klant in.`);
    uit.add(a);
  }
  return [...uit];
}

export const klantVan = (me: number, id: unknown): KlantRij => {
  const k = db.prepare("SELECT * FROM klanten WHERE id = ? AND user_id = ?").get(String(id), me) as KlantRij | undefined;
  if (!k) throw fail(404, "Deze klant bestaat niet meer");
  return k;
};
/** De map van deze klant in Bestanden: Klanten / naam. Bestaat hij al, dan gebruiken we die. */
export function mapVanKlant(me: number, k: KlantRij): number {
  const er = k.map_id === null ? undefined : getFile(k.map_id); if (er && !er.deleted_at && er.user_id === me) return er.id;
  const naam = k.naam.replace(/[/\\]/g, "-"), taal = taalVoor(me), top = vertaalBericht(taal, "Klanten", { los: true });
  return db.transaction(() => {
    const map = (ouder: number | null, n: string) => { const f = childByName(me, ouder, n); if (f && !f.is_folder) throw fail(409, "Er staat hier al iets met deze naam"); return f ?? createFolder(me, ouder, n); };
    // Elk bedrijf een eigen map, in zijn eigen omgeving.
    const eerste = zaken(me)[0], z = zaakVan(me, "klant", k.id) ?? eerste, kop = z && z.id !== eerste.id ? `${top} ${z.naam.replace(/[/\\]/g, "-")}` : top, er = childByName(me, null, kop), klanten = map(null, kop);
    if (!er && z) zetPlek(me, "bestand", klanten.id, z.id);
    const f = map(klanten.id, naam);
    db.prepare("UPDATE klanten SET map_id = ?, gewijzigd = ? WHERE id = ?").run(f.id, Date.now(), k.id);
    return f.id;
  })();
}

export const projectVan = (me: number, id: unknown): ProjectRij => {
  const p = db.prepare("SELECT * FROM klant_projecten WHERE id = ? AND user_id = ?").get(String(id), me) as ProjectRij | undefined;
  if (!p) throw fail(404, "Dit project bestaat niet meer");
  return p;
};
export const adressenVan = (k: Pick<KlantRij, "adressen">): string[] => { try { return JSON.parse(k.adressen); } catch { return []; } };
/** Van het bedrijf dat open staat; met `alle` van al je bedrijven. */
export const alleKlanten = (me: number, alle = false) => db.prepare(`SELECT * FROM klanten WHERE user_id = ?${alle ? "" : hier(me, "klant", "klanten.id")} ORDER BY naam COLLATE NOCASE, id`).all(me) as KlantRij[];

/** Een lijst klanten om snel in te zoeken; bij duizenden klanten en afspraken scheelt dat seconden. Eén keer per lijst gemaakt. */
interface Zoeker { heel: Map<string, KlantRij>; domein: Map<string, KlantRij>; /** Op het eerste woord van de naam: de hele naam, en de plek in de lijst. */ naam: Map<string, { naam: string; nr: number }[]> }
const zoekers = new WeakMap<KlantRij[], Zoeker>();
const woorden = (s: string) => plat(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
function zoekerVan(klanten: KlantRij[]): Zoeker {
  let z = zoekers.get(klanten); if (z) return z;
  z = { heel: new Map(), domein: new Map(), naam: new Map() };
  klanten.forEach((k, nr) => {
    for (const a of adressenVan(k)) { const m = a.startsWith("@") ? z!.domein : z!.heel; if (!m.has(a)) m.set(a, k); }
    const naam = woorden(k.naam), eerste = naam.split(" ")[0];
    if (plat(k.naam).trim().length >= 3 && naam) { const l = z!.naam.get(eerste); if (l) l.push({ naam, nr }); else z!.naam.set(eerste, [{ naam, nr }]); }
  });
  zoekers.set(klanten, z);
  return z;
}
/** Bij welke klant hoort dit mailadres? Een heel adres gaat voor een domein. */
export function klantBij(klanten: KlantRij[], adres: string): KlantRij | undefined {
  const a = adres.trim().toLowerCase(); if (!a) return undefined;
  const z = zoekerVan(klanten);
  return z.heel.get(a) ?? z.domein.get(a.slice(a.lastIndexOf("@")));
}
/** De eerste klant van wie de naam als los woord in de titel staat: "Bos" hoort niet bij "Boswandeling". */
function klantInTekst(klanten: KlantRij[], tekst: string): KlantRij | undefined {
  const z = zoekerVan(klanten), t = woorden(tekst), ruim = ` ${t} `; let nr = Infinity;
  for (const w of new Set(t.split(" "))) for (const k of z.naam.get(w) ?? []) if (k.nr < nr && ruim.includes(` ${k.naam} `)) nr = k.nr;
  return klanten[nr];
}

// ───────── Mail ─────────

export const adressenIn = (json: string | null): { address: string; name?: string }[] => { try { return (JSON.parse(json || "[]") as { address: string; name?: string }[]).filter((a) => a?.address); } catch { return []; } };
/** Mail van of aan deze adressen, in elk postvak waar deze persoon in mag. */
export function mailSql(me: number, adressen: string[]): { sql: string; params: string[] } | null {
  if (!adressen.length) return null;
  const like = (s: string) => s.replace(/[\\%_]/g, "\\$&"), vak = mijnPostvakken(me).join(","), heel = adressen.filter((a) => !a.startsWith("@")), domein = adressen.filter((a) => a.startsWith("@"));
  const van = [...(heel.length ? [`lower(from_addr) IN (${heel.map(() => "?").join(",")})`] : []), ...domein.map(() => "lower(from_addr) LIKE ? ESCAPE '\\'")];
  const aan = adressen.map(() => "(to_addrs LIKE ? ESCAPE '\\' OR cc_addrs LIKE ? ESCAPE '\\')");
  // Eerst uit een index welke berichten het zijn, dan pas die berichten zelf lezen: anders gaat elke keer alle mail langs.
  return {
    sql: `user_id IN (${vak}) AND id IN (SELECT id FROM messages INDEXED BY messages_van WHERE user_id IN (${vak}) AND (${van.join(" OR ")}) AND id NOT IN (SELECT id FROM messages INDEXED BY messages_tellen WHERE user_id IN (${vak}) AND folder = 'sent') UNION SELECT id FROM messages WHERE user_id IN (${vak}) AND folder = 'sent' AND (${aan.join(" OR ")})) AND folder NOT IN ('trash','spam','drafts')`,
    params: [...heel, ...domein.map((d) => `%${like(d)}`), ...adressen.flatMap((a) => { const l = a.startsWith("@") ? `%${like(a)}"%` : `%"${like(a)}"%`; return [l, l]; })],
  };
}

/** Per mailadres: hoe vaak en wanneer het laatst, in en uit. Zo lang er geen mail bij komt, rekenen we dit één keer uit. */
interface Druk { naam: string; in: number; uit: number; laatst: number }
const geheugen = new Map<number, { stand: string; druk: Promise<Map<string, Druk>> }>();
/** Aan wie een verzonden bericht ging. Dat verandert niet meer, dus elk bericht lezen we hooguit één keer. */
const verzonden = new Map<number, Map<string, { address: string; name?: string }[]>>();
export function mailDruk(me: number): Promise<Map<string, Druk>> {
  const stand = standVan(me).mail, g = geheugen.get(me);
  if (g?.stand === stand) return g.druk;
  if (geheugen.size > 200) { geheugen.clear(); verzonden.clear(); }
  const druk = rekenDruk(me); geheugen.set(me, { stand, druk });
  druk.catch(() => { if (geheugen.get(me)?.druk === druk) geheugen.delete(me); });
  return druk;
}
/** Naast de cloud (leesdraad.ts): dit gaat over alle mail, en van elk verzonden bericht leest het de rij zelf. */
async function rekenDruk(me: number): Promise<Map<string, Druk>> {
  const druk = new Map<string, Druk>(), vak = mijnPostvakken(me).join(","), van = Date.now() - 3 * 365 * DAG;
  const geef = (a: string) => { let d = druk.get(a); if (!d) druk.set(a, (d = { naam: "", in: 0, uit: 0, laatst: 0 })); return d; };
  // Alleen uit de indexen; de naam zoekt `naamBij` op als die nodig is. MATERIALIZED: anders leest SQLite voor het tellen toch elk bericht zelf.
  for (const [adres, n, laatst] of await ernaast(`WITH x AS MATERIALIZED (SELECT lower(from_addr) AS adres, date FROM messages INDEXED BY messages_van WHERE user_id IN (${vak})
      AND id NOT IN (SELECT id FROM messages INDEXED BY messages_tellen WHERE user_id IN (${vak}) AND folder IN ('sent','trash','spam','drafts')))
    SELECT adres, COUNT(*), MAX(date) FROM x WHERE adres IS NOT NULL GROUP BY adres`).raw<[string, number, number]>().all()) Object.assign(geef(adres), { in: n, laatst });
  const was = verzonden.get(me), nu = new Map<string, { address: string; name?: string }[]>();
  const lijst = await ernaast(`SELECT id, date FROM messages INDEXED BY messages_tellen WHERE user_id IN (${vak}) AND folder = 'sent' AND date > ?`).raw<[number, number]>().all(van);
  const nieuw = lijst.filter(([id, op]) => !was?.has(`${id}:${op}`)).map(([id]) => id);
  const gelezen = new Map(nieuw.length ? (await ernaast("SELECT id, to_addrs, cc_addrs FROM messages WHERE id IN (SELECT value FROM json_each(?))").raw<[number, string | null, string | null]>().all(JSON.stringify(nieuw)))
    .map(([id, aan, cc]) => [id, [...adressenIn(aan), ...adressenIn(cc)].map(({ address, name }) => ({ address, name }))] as const) : []);
  for (const [id, op] of lijst) {
    const sleutel = `${id}:${op}`, aan = was?.get(sleutel) ?? gelezen.get(id); if (!aan) continue; // net weggegooid
    nu.set(sleutel, aan);
    for (const a of aan) { const d = geef(a.address.toLowerCase()); d.naam ||= a.name ?? ""; d.uit++; d.laatst = Math.max(d.laatst, op); }
  }
  verzonden.set(me, nu);
  return druk;
}
/** Zoals iemand zichzelf noemde in zijn laatste berichten. */
const naamBij = (me: number, adres: string) => (db.prepare(`SELECT from_name FROM messages WHERE user_id IN (${mijnPostvakken(me).join(",")}) AND lower(from_addr) = ? ORDER BY date DESC LIMIT 5`).pluck().all(adres) as (string | null)[]).find(Boolean) ?? "";

// ───────── Agenda ─────────

export interface Keer { id: number; titel: string; plek: string; begin: number; eind: number; heleDag: boolean; klant?: string }
type Afspraak = EventRow & { gasten: string | null; vast: string | null };
/** Afspraken in een periode die bij een klant horen: zelf gekoppeld, een gast met zijn adres, of zijn naam in de titel. */
export function klantAfspraken(me: number, klanten: KlantRij[], van: number, tot: number): Keer[] {
  if (!klanten.length) return [];
  const rijen = db.prepare(`SELECT e.*, (SELECT json_group_array(lower(g.address)) FROM event_guests g WHERE g.event_id = e.id) AS gasten,
      (SELECT k.klant_id FROM klant_koppelingen k WHERE k.user_id = ? AND k.soort = 'agenda' AND k.ding = e.id LIMIT 1) AS vast
    FROM events e WHERE ${calendarAccessSql("e")} AND e.start < ? AND (e.rrule IS NOT NULL OR e.end > ?)`).all(me, me, me, tot, van) as Afspraak[];
  const uit: Keer[] = [], prive = priveAgendas(me);
  for (const e of rijen) {
    if (!e.vast && prive.has(e.calendar_id)) continue; // zelf gekoppeld aan een klant blijft staan
    const gasten = JSON.parse(e.gasten || "[]") as string[];
    const k = (e.vast ? klanten.find((x) => x.id === e.vast) : undefined) ?? gasten.map((g) => klantBij(klanten, g)).find(Boolean) ?? klantInTekst(klanten, `${e.title} ${e.location ?? ""}`);
    if (!k) continue;
    let keren: ReturnType<typeof expand> = [];
    try { keren = expand(e, van, tot); } catch { /* een vreemde herhaling uit een import */ }
    for (const o of keren.slice(0, 400)) uit.push({ id: e.id, titel: e.title, plek: e.location ?? "", begin: o.occurrence_start, eind: o.occurrence_end, heleDag: !!e.all_day, klant: k.id });
  }
  return uit.sort((a, b) => a.begin - b.begin);
}

// ───────── Laatste contact ─────────

/** Wanneer sprak je elke klant voor het laatst: mail, een afspraak die geweest is, of een contactmoment. */
export async function laatsteContact(me: number, klanten: KlantRij[], nu = Date.now()): Promise<Map<string, number>> {
  const uit = new Map<string, number>(), zet = (id: string, op: number) => { if (op <= nu && op > (uit.get(id) ?? 0)) uit.set(id, op); };
  for (const r of db.prepare("SELECT klant_id, MAX(moment) AS op FROM klant_contact WHERE user_id = ? AND moment <= ? GROUP BY klant_id").all(me, nu) as { klant_id: string; op: number }[]) zet(r.klant_id, r.op);
  const heel = new Map<string, string[]>(), domein = new Map<string, string[]>();
  for (const k of klanten) for (const a of adressenVan(k)) { const m = a.startsWith("@") ? domein : heel, s = a.replace(/^@/, ""); m.set(s, [...(m.get(s) ?? []), k.id]); }
  if (heel.size || domein.size) for (const [adres, d] of await mailDruk(me)) for (const id of [...(heel.get(adres) ?? []), ...(domein.get(domeinVan(adres)) ?? [])]) zet(id, d.laatst);
  for (const a of klantAfspraken(me, klanten, nu - 400 * DAG, nu)) zet(a.klant!, a.begin);
  return uit;
}

registreerSoort({ id: "werk.contact", onderdeel: "werk", naam: "Lang geen contact met een klant", uitleg: "Als je bij een klant koos na hoeveel dagen je het wilt weten.", standaard: { belang: "stil" },
  doen: ["Bel of mail je klant en schrijf het op bij de klant. Dan begint het tellen opnieuw.", "Komt dit te vaak? Kies bij de klant een langere tijd."], knop: "Naar de klant" });
/** Eén keer per dag per persoon; dezelfde stilte geeft nooit een tweede melding. */
const gekeken = new Map<number, number>();
export async function contactRonde(nu = Date.now()) {
  if (!runtime.isLeader() || blocked() || !onderdeelAan("werk")) return;
  for (const { id: me } of listUsers().filter((u) => u.status === "active")) {
    if ((gekeken.get(me) ?? 0) > nu - 6 * 36e5) continue;
    gekeken.set(me, nu); if (!onderdeelAan("werk", me)) continue;
    const klanten = alleKlanten(me).filter((k) => k.contact_dagen && k.status !== "archief"); if (!klanten.length) continue;
    const laatst = await laatsteContact(me, klanten, nu), taal = taalVoor(me); if (!runtime.isLeader()) return;
    for (const k of klanten) {
      const op = laatst.get(k.id) ?? k.gemaakt, dagen = Math.floor((nu - op) / DAG);
      if (dagen >= k.contact_dagen!) meld(me, "werk.contact", { titel: k.naam, tekst: vertaalBericht(taal, `Al ${dagen} dagen geen contact.`, { los: true }), vertaald: true, link: `werk/klant/${k.id}`, sleutel: `contact:${k.id}:${op}` }, nu);
    }
  }
}
export const vergeetRonde = () => gekeken.clear();

// ───────── Wat het scherm krijgt ─────────

const openMinuten = (me: number) => new Map((db.prepare(`SELECT klant_id, SUM(minuten) AS n FROM uren WHERE user_id = ? AND ${OPEN_UREN} AND klant_id IS NOT NULL GROUP BY klant_id`).all(me) as { klant_id: string; n: number }[]).map((r) => [r.klant_id, r.n]));
export const klantView = (k: KlantRij) => ({
  ...(meerZaken(k.user_id).length ? { bedrijf: zaakVan(k.user_id, "klant", k.id)!.id } : {}),
  id: k.id, naam: k.naam, soort: k.soort, status: k.status, adressen: adressenVan(k), telefoon: k.telefoon, plaats: k.plaats, kvk: k.kvk, btw: k.btw, nummer: k.nummer,
  tarief: k.tarief, notitie: k.notitie, map: k.map_id, contactDagen: k.contact_dagen,
});
export const projectView = (p: ProjectRij) => ({ team: db.prepare("SELECT COUNT(*) FROM project_team WHERE project_id = ?").pluck().get(p.id) as number, id: p.id, klant: p.klant_id, naam: p.naam, budget: p.budget, tarief: p.tarief, klaar: p.klaar,
  minuten: db.prepare("SELECT COALESCE(SUM(minuten),0) FROM uren WHERE project_id = ?").pluck().get(p.id) as number });

interface Moment { soort: "mail" | "agenda" | "contact" | "taak" | "notitie"; id: number | string; op: number; titel: string; tekst?: string; uit?: boolean; hoe?: string; heleDag?: boolean }
/** Alles van één klant op volgorde, het nieuwste eerst. `voor` = verder terug dan dit moment. */
async function tijdlijn(me: number, k: KlantRij, voor: number, aantal: number): Promise<Moment[]> {
  const m = mailSql(me, adressenVan(k)), uit: Moment[] = [];
  if (m) for (const r of await ernaast(`SELECT id, subject, snippet, date, folder FROM messages WHERE id IN (SELECT id FROM messages INDEXED BY messages_tellen WHERE ${m.sql} AND date < ? ORDER BY date DESC LIMIT ?) ORDER BY date DESC`).all(...m.params, voor, aantal) as any[])
    uit.push({ soort: "mail", id: r.id, op: r.date, titel: r.subject || "", tekst: r.snippet ?? "", uit: r.folder === "sent" });
  for (const r of db.prepare("SELECT * FROM klant_contact WHERE klant_id = ? AND moment < ? ORDER BY moment DESC LIMIT ?").all(k.id, voor, aantal) as any[]) uit.push({ soort: "contact", id: r.id, op: r.moment, titel: "", hoe: r.soort, tekst: r.tekst });
  // Verder dan twee jaar terug kijken we alleen in mail en contactmomenten; een lange reeks afspraken uitrekenen kost tijd.
  const tot = Math.min(voor, Date.now());
  for (const a of klantAfspraken(me, [k], tot - 730 * DAG, tot).reverse().slice(0, aantal)) if (a.begin < voor) uit.push({ soort: "agenda", id: a.id, op: a.begin, titel: a.titel, tekst: a.plek, heleDag: a.heleDag });
  for (const r of db.prepare(`SELECT t.id, t.title, t.done_at FROM klant_koppelingen x JOIN tasks t ON t.id = x.ding WHERE x.klant_id = ? AND x.soort = 'taak' AND ${takenAccessSql("t")} AND t.deleted_at IS NULL AND t.done_at < ? ORDER BY t.done_at DESC LIMIT ?`).all(k.id, me, me, voor, aantal) as any[]) uit.push({ soort: "taak", id: r.id, op: r.done_at, titel: r.title });
  for (const r of db.prepare(`SELECT n.id, n.title, substr(n.body,1,200) AS begin, n.updated FROM klant_koppelingen x JOIN user_notes n ON n.id = x.ding WHERE x.klant_id = ? AND x.soort = 'notitie' AND ${notitieAccessSql("n")} AND n.deleted_at IS NULL AND n.updated < ? ORDER BY n.updated DESC LIMIT ?`).all(k.id, me, me, voor, aantal) as any[]) uit.push({ soort: "notitie", id: r.id, op: r.updated, titel: r.title, tekst: r.begin });
  return uit.sort((a, b) => b.op - a.op).slice(0, aantal);
}

/** Mensen met wie je heen en weer mailt en die nog geen klant zijn; die van een bedrijf samen onder hun domein. */
export async function voorstellen(me: number, aantal = 12) {
  const klanten = alleKlanten(me), eigen = new Set(listUsers().map((u) => domeinVan(u.address))), sinds = Date.now() - 365 * DAG;
  const kaarten = new Map((db.prepare("SELECT vcard FROM contacts WHERE user_id = ?").pluck().all(me) as string[]).flatMap((v) => { const d = detailsVan(v); return d.emails.map((e): [string, string] => [e.waarde.toLowerCase(), d.bedrijf]); }));
  const groep = new Map<string, { naam: string; adressen: string[]; bericht: number; laatst: number }>();
  const druk = await mailDruk(me);
  for (const [adres, d] of druk) {
    if (!d.in || !d.uit || d.laatst < sinds || !adres.includes("@") || eigen.has(domeinVan(adres)) || /^(no-?reply|noreply|info-noreply|mailer-daemon|notifications?)@/.test(adres) || klantBij(klanten, adres)) continue;
    const dom = domeinVan(adres), samen = !VOOR_IEDEREEN.has(dom), sleutel = samen ? `@${dom}` : adres, g = groep.get(sleutel);
    const naam = kaarten.get(adres) || (samen ? dom.split(".").at(-2)!.replace(/^./, (c) => c.toUpperCase()) : "");
    if (g) { g.bericht += d.in + d.uit; g.laatst = Math.max(g.laatst, d.laatst); } else groep.set(sleutel, { naam, adressen: [sleutel], bericht: d.in + d.uit, laatst: d.laatst });
  }
  return [...groep.values()].sort((a, b) => b.bericht - a.bericht).slice(0, aantal).map((g) => ({ ...g, naam: g.naam || naamBij(me, g.adressen[0]) || druk.get(g.adressen[0])?.naam || g.adressen[0] }));
}

const orNull = (type: string, rest: object) => ({ type: [type, "null"], ...rest });
const cent = orNull("integer", { minimum: 0, maximum: 10_000_000 }), tekst = (n: number) => string(n);
const klantBody = { naam: tekst(200), soort: { enum: ["bedrijf", "persoon"] }, status: { enum: STATUS }, adressen: list(tekst(320), 50), telefoon: tekst(100), plaats: tekst(300), kvk: tekst(40), btw: tekst(40), nummer: tekst(60), tarief: cent, notitie: tekst(20_000), contactDagen: orNull("integer", { minimum: 1, maximum: 3650 }), bedrijf: integer(1) };
type KlantBody = { naam?: string; soort?: string; status?: KlantRij["status"]; adressen?: string[]; telefoon?: string; plaats?: string; kvk?: string; btw?: string; nummer?: string; tarief?: number | null; notitie?: string; contactDagen?: number | null; /** De omgeving van je bedrijf, als je er meer hebt. */ bedrijf?: number };
const naamGoed = (s: string) => { const n = s.normalize("NFC").replace(/\s+/g, " ").trim(); if (!n) throw fail(400, "Geef een naam op"); return n; };

/** Een taak, notitie of afspraak aan een klant hangen; alleen wat je zelf ook kunt zien. */
export function koppel(me: number, klant: string, soort: Koppel, ding: number, los = false) {
  if (los) { db.prepare("DELETE FROM klant_koppelingen WHERE klant_id = ? AND soort = ? AND ding = ?").run(klant, soort, ding); return; }
  const kan = soort === "taak" ? `SELECT 1 FROM tasks t WHERE id = ? AND ${takenAccessSql("t")}` : soort === "notitie" ? `SELECT 1 FROM user_notes n WHERE id = ? AND ${notitieAccessSql("n")}` : `SELECT 1 FROM events e WHERE id = ? AND ${calendarAccessSql("e")}`;
  if (!db.prepare(kan).get(ding, me, me)) throw fail(404, "Dit bestaat niet meer");
  db.prepare("INSERT OR IGNORE INTO klant_koppelingen (klant_id, soort, ding, user_id) VALUES (?,?,?,?)").run(klant, soort, ding, me);
}

export function klantRoutes(app: FastifyInstance) {
  werkSetup(app);
  type Id = { Params: { id: string } };
  const van = (req: FastifyRequest) => klantVan(uid(req), (req.params as { id: string }).id);

  app.get("/api/klanten", async (req) => {
    const me = uid(req), rijen = alleKlanten(me), laatst = await laatsteContact(me, rijen), open = openMinuten(me);
    const l = meerZaken(me), mijn = new Set(rijen.map((k) => k.id));
    return { ...(l.length ? { bedrijven: l.map(({ id, naam, kleur }) => ({ id, naam, kleur })), bedrijf: openZaak(me)?.id ?? null } : {}), items: inEenKeer(() => rijen.map((k) => ({ ...klantView(k), laatst: laatst.get(k.id) ?? null, openMinuten: open.get(k.id) ?? 0 }))),
      projecten: (db.prepare("SELECT * FROM klant_projecten WHERE user_id = ? AND klaar IS NULL ORDER BY naam COLLATE NOCASE").all(me) as ProjectRij[]).filter((p) => mijn.has(p.klant_id)).map((p) => ({ id: p.id, klant: p.klant_id, naam: p.naam })) };
  });
  app.get("/api/klant-voorstellen", async (req) => ({ items: await voorstellen(uid(req)) }));
  /** Welke klant hoort er bij dit mailadres? Voor de knop bij een bericht. */
  app.get<{ Querystring: { adres: string } }>("/api/klant-bij", { schema: { querystring: object({ adres: tekst(320) }, ["adres"]) } }, async (req) => {
    const me = uid(req), adres = req.query.adres.trim().toLowerCase(), k = klantBij(alleKlanten(me), adres); if (k) return { klant: { id: k.id, naam: k.naam }, nieuw: null };
    // Alleen iemand met wie je heen en weer mailt, is misschien een klant.
    const v = (await voorstellen(me, 500)).find((x) => x.adressen.some((a) => (a.startsWith("@") ? adres.endsWith(a) : a === adres))); return { klant: null, nieuw: v ? { naam: v.naam, adressen: v.adressen } : null };
  });

  const bewaar = (me: number, b: KlantBody, oud?: KlantRij) => {
    const n = { naam: b.naam === undefined ? oud!.naam : naamGoed(b.naam), soort: b.soort ?? oud?.soort ?? "bedrijf", status: b.status ?? oud?.status ?? "actief", adressen: b.adressen ? JSON.stringify(schoneAdressen(b.adressen)) : oud?.adressen ?? "[]",
      telefoon: (b.telefoon ?? oud?.telefoon ?? "").trim(), plaats: (b.plaats ?? oud?.plaats ?? "").trim(), kvk: (b.kvk ?? oud?.kvk ?? "").trim(), btw: (b.btw ?? oud?.btw ?? "").trim(), nummer: (b.nummer ?? oud?.nummer ?? "").trim(),
      tarief: b.tarief === undefined ? oud?.tarief ?? null : b.tarief, notitie: b.notitie ?? oud?.notitie ?? "", contact: b.contactDagen === undefined ? oud?.contact_dagen ?? null : b.contactDagen };
    // Dezelfde klant mag bij twee van je bedrijven staan, elk met een eigen dossier.
    const l = meerZaken(me), bij = !l.length ? undefined : b.bedrijf ? l.find((z) => z.id === b.bedrijf) : oud ? zaakVan(me, "klant", oud.id) : openZaak(me) ?? l[0]; if (l.length && !bij) throw fail(400, "Dit bedrijf bestaat niet meer");
    if (b.adressen) {
      const mijn = adressenVan(n), anderen = alleKlanten(me, true).filter((k) => k.id !== oud?.id && adressenVan(k).some((a) => mijn.includes(a)) && (!bij || zaakVan(me, "klant", k.id)!.id === bij.id)), dubbel = adressenVan(n).find((a) => anderen.some((k) => adressenVan(k).includes(a)));
      if (dubbel) throw fail(409, `${dubbel} hoort al bij ${anderen.find((k) => adressenVan(k).includes(dubbel))!.naam}`);
    }
    const id = oud?.id ?? crypto.randomUUID(), nu = Date.now();
    if (oud) db.prepare("UPDATE klanten SET naam=@naam, soort=@soort, status=@status, adressen=@adressen, telefoon=@telefoon, plaats=@plaats, kvk=@kvk, btw=@btw, nummer=@nummer, tarief=@tarief, notitie=@notitie, contact_dagen=@contact, gewijzigd=@nu WHERE id=@id").run({ ...n, nu, id });
    else {
      if ((db.prepare("SELECT COUNT(*) FROM klanten WHERE user_id = ?").pluck().get(me) as number) >= MAX_KLANTEN) throw fail(400, `Je kunt hooguit ${MAX_KLANTEN} klanten bewaren`);
      db.prepare("INSERT INTO klanten (id,user_id,naam,soort,status,adressen,telefoon,plaats,kvk,btw,nummer,tarief,notitie,contact_dagen,gemaakt,gewijzigd) VALUES (@id,@me,@naam,@soort,@status,@adressen,@telefoon,@plaats,@kvk,@btw,@nummer,@tarief,@notitie,@contact,@nu,@nu)").run({ ...n, nu, id, me });
    }
    if (bij) { if (!oud) zetZaak(me, "klant", id, bij.id); else if (zaakVan(me, "klant", id)!.id !== bij.id) verhuisKlant(me, id, bij.id); }
    return klantView(klantVan(me, id));
  };
  app.post<{ Body: KlantBody }>("/api/klanten", { schema: { body: object(klantBody, ["naam"]) } }, async (req) => db.transaction(() => bewaar(uid(req), req.body))());
  app.patch<Id & { Body: KlantBody }>("/api/klanten/:id", { schema: { body: object(klantBody) } }, async (req) => db.transaction(() => bewaar(uid(req), req.body, van(req)))());
  /** Uren en ritten horen bij je administratie: zolang die er zijn, gaat een klant naar het archief en niet weg. */
  app.delete<Id>("/api/klanten/:id", async (req) => {
    const k = van(req);
    if (db.prepare("SELECT 1 FROM uren_samen s JOIN klant_projecten p ON p.id = s.project_id WHERE p.klant_id = ? LIMIT 1").get(k.id)) throw fail(409, "Bij deze klant schreven collega's uren. Zet de klant op Archief, dan blijft hun administratie kloppen.");
    if (db.prepare("SELECT 1 FROM uren WHERE klant_id = ? UNION SELECT 1 FROM ritten WHERE klant_id = ? UNION SELECT 1 FROM facturen WHERE klant_id = ? UNION SELECT 1 FROM offertes WHERE klant_id = ? LIMIT 1").get(k.id, k.id, k.id, k.id)) throw fail(409, "Bij deze klant staan uren, ritten, offertes of facturen. Zet de klant op Archief, dan blijft je administratie kloppen.");
    db.transaction(() => {
      for (const t of ["klant_projecten", "klant_contact", "klant_koppelingen", "klant_factuur", "factuur_herhalen", "inkoop_door", "klant_afspraken", "uren_dekking", "urenbriefjes"]) db.prepare(`DELETE FROM ${t} WHERE klant_id = ?`).run(k.id);
      wisKlantpagina(k.id);
      db.prepare("DELETE FROM project_team WHERE project_id NOT IN (SELECT id FROM klant_projecten)").run();
      db.prepare("UPDATE uren_klok SET klant_id = NULL, project_id = NULL WHERE klant_id = ?").run(k.id);
      db.prepare("DELETE FROM klanten WHERE id = ?").run(k.id);
    })();
    return { ok: true };
  });

  app.get<Id>("/api/klanten/:id", async (req) => {
    const me = uid(req), k = van(req), nu = Date.now(), m = mailSql(me, adressenVan(k)), maand = new Date(nu).toISOString().slice(0, 7);
    const taken = db.prepare(`SELECT t.id, t.title AS titel, t.due AS datum FROM klant_koppelingen x JOIN tasks t ON t.id = x.ding WHERE x.klant_id = ? AND x.soort = 'taak' AND ${takenAccessSql("t")} AND t.deleted_at IS NULL AND t.done_at IS NULL ORDER BY t.due IS NULL, t.due, t.id LIMIT 50`).all(k.id, me, me);
    const map = k.map_id === null ? undefined : getFile(k.map_id), uren = db.prepare("SELECT COALESCE(SUM(minuten),0) FROM uren WHERE klant_id = ? AND dag LIKE ?").pluck();
    return {
      ...klantView(k), map: map && !map.deleted_at && map.user_id === me ? { id: map.id, bestanden: db.prepare("SELECT COUNT(*) FROM files WHERE parent_id = ? AND deleted_at IS NULL").pluck().get(map.id) } : null,
      laatst: (await laatsteContact(me, [k], nu)).get(k.id) ?? null, mails: m ? await ernaast(`SELECT COUNT(*) FROM messages INDEXED BY messages_tellen WHERE ${m.sql}`).pluck<number>().get(...m.params) : 0,
      straks: klantAfspraken(me, [k], nu, nu + 90 * DAG).slice(0, 5), taken, projecten: (db.prepare("SELECT * FROM klant_projecten WHERE klant_id = ? ORDER BY klaar IS NOT NULL, naam COLLATE NOCASE").all(k.id) as ProjectRij[]).map(projectView),
      uren: { maand: uren.get(k.id, `${maand}%`), jaar: uren.get(k.id, `${maand.slice(0, 4)}%`), open: openMinuten(me).get(k.id) ?? 0 }, tijdlijn: await tijdlijn(me, k, Number.MAX_SAFE_INTEGER, 20),
    };
  });
  app.get<Id & { Querystring: { voor: number; aantal?: number } }>("/api/klanten/:id/tijdlijn", { schema: { querystring: object({ voor: integer(0), aantal: integer(1, 100) }, ["voor"]) } }, async (req) => ({ items: await tijdlijn(uid(req), van(req), req.query.voor, req.query.aantal ?? 20) }));

  app.post<Id>("/api/klanten/:id/map", async (req) => ({ id: mapVanKlant(uid(req), van(req)) }));

  app.post<Id & { Body: { soort: (typeof CONTACT)[number]; moment?: number; tekst?: string } }>("/api/klanten/:id/contact", { schema: { body: object({ soort: { enum: CONTACT }, moment: integer(0, 7_258_118_400_000), tekst: tekst(20_000) }, ["soort"]) } }, async (req) => {
    const k = van(req), id = crypto.randomUUID(), nu = Date.now();
    db.prepare("INSERT INTO klant_contact (id,user_id,klant_id,moment,soort,tekst,gemaakt) VALUES (?,?,?,?,?,?,?)").run(id, uid(req), k.id, req.body.moment ?? nu, req.body.soort, (req.body.tekst ?? "").trim(), nu);
    return { id };
  });
  app.delete<{ Params: { id: string } }>("/api/klant-contact/:id", async (req) => {
    if (!db.prepare("DELETE FROM klant_contact WHERE id = ? AND user_id = ?").run(req.params.id, uid(req)).changes) throw fail(404, "Dit bestaat niet meer");
    return { ok: true };
  });
  app.post<Id & { Body: { soort: Koppel; ding: number; los?: boolean } }>("/api/klanten/:id/koppel", { schema: { body: object({ soort: { enum: KOPPEL }, ding: integer(1), los: { type: "boolean" } }, ["soort", "ding"]) } }, async (req) => {
    koppel(uid(req), van(req).id, req.body.soort, req.body.ding, req.body.los); return { ok: true };
  });

  const projectBody = { naam: tekst(200), budget: orNull("integer", { minimum: 1, maximum: 6_000_000 }), tarief: cent, klaar: { type: "boolean" } };
  type PB = { naam?: string; budget?: number | null; tarief?: number | null; klaar?: boolean };
  app.post<Id & { Body: PB }>("/api/klanten/:id/projecten", { schema: { body: object(projectBody, ["naam"]) } }, async (req) => {
    const k = van(req), id = crypto.randomUUID();
    db.prepare("INSERT INTO klant_projecten (id,user_id,klant_id,naam,budget,tarief,gemaakt) VALUES (?,?,?,?,?,?,?)").run(id, uid(req), k.id, naamGoed(req.body.naam!), req.body.budget ?? null, req.body.tarief ?? null, Date.now());
    return projectView(projectVan(uid(req), id));
  });
  app.patch<Id & { Body: PB }>("/api/projecten/:id", { schema: { body: object(projectBody) } }, async (req) => {
    const p = projectVan(uid(req), req.params.id), b = req.body;
    db.prepare("UPDATE klant_projecten SET naam=?, budget=?, tarief=?, klaar=? WHERE id=?").run(b.naam === undefined ? p.naam : naamGoed(b.naam), b.budget === undefined ? p.budget : b.budget, b.tarief === undefined ? p.tarief : b.tarief, b.klaar === undefined ? p.klaar : b.klaar ? p.klaar ?? Date.now() : null, p.id);
    return projectView(projectVan(uid(req), p.id));
  });
  app.delete<Id>("/api/projecten/:id", async (req) => {
    const p = projectVan(uid(req), req.params.id);
    if (db.prepare("SELECT 1 FROM uren WHERE project_id = ? UNION SELECT 1 FROM uren_samen WHERE project_id = ? LIMIT 1").get(p.id, p.id)) throw fail(409, "Bij dit project staan uren. Zet het op Klaar, dan blijft je administratie kloppen.");
    db.prepare("UPDATE uren_klok SET project_id = NULL WHERE project_id = ?").run(p.id); db.prepare("DELETE FROM klant_projecten WHERE id = ?").run(p.id); db.prepare("DELETE FROM project_team WHERE project_id = ?").run(p.id);
    return { ok: true };
  });
}

zoekbron({ soort: "klanten", zakelijk: true, titel: "Klanten", icoon: "bedrijf", zoek(me, woorden, aantal, vanaf) {
  if (!onderdeelAan("werk", me) || !getUser(me)) return { totaal: 0, items: [] };
  const raak = alleKlanten(me).filter((k) => { const t = plat(`${k.naam} ${adressenVan(k).join(" ")} ${k.telefoon} ${k.plaats} ${k.kvk} ${k.btw} ${k.nummer} ${k.notitie}`); return woorden.every((w) => t.includes(w)); });
  return { totaal: raak.length, items: raak.slice(vanaf, vanaf + aantal).map((k) => ({ id: k.id, titel: k.naam, sub: [k.plaats, adressenVan(k)[0]].filter(Boolean).join(" · "), naar: `#werk/klant/${k.id}` })) };
} });
