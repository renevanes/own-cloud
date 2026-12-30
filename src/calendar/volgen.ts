import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { db, getSetting, setSetting } from "../db.js";
import { requireAuth, uid } from "../auth.js";
import { object, string } from "../apiContract.js";
import { runtime } from "../cluster/runtime.js";
import { isNotLeader } from "../cluster/fence.js";
import { contactAccessSql } from "../contacten/boeken.js";
import { detailsVan } from "../contacten/kaart.js";
import { haalOp, veiligAdres } from "../veiligophalen.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { listUsers } from "../users.js";
import { meld } from "../meldingen/index.js";
import { keuze, lees } from "../meldingen/instellingen.js";
import { registreerSoort, soort as meldSoort } from "../meldingen/soorten.js";
import { isTijd, wandDag } from "../meldingen/rondes.js";
import { plaatsNieuw } from "../omgevingen/index.js";
import { exportIcs, importIcs } from "./ics.js";
import type { EventRow } from "./recurrence.js";

/**
 * Agenda's die zichzelf vullen: een agenda op een webadres (iCal), de schoolvakanties, de feestdagen, en de verjaardagen uit je
 * contacten. Je kunt ze bekijken, delen en een kleur geven, maar er niets in wijzigen: de bron bepaalt wat erin staat.
 * Elke soort levert een iCal-tekst; is die hetzelfde als de vorige keer, dan gebeurt er niets.
 *
 * Een agenda van een andere dienst (soort "dienst": Google, iCloud, Nextcloud) vult src/bijhouden; hier staat alleen dat je hem volgt.
 */
export const VOLGEN_FEATURE = "agenda-volgen-v1";
export const SOORTEN = ["adres", "vakanties", "feestdagen", "verjaardagen"] as const;
type Soort = (typeof SOORTEN)[number] | "dienst" | Eigen;
/** Agenda's die een onderdeel van de cloud zelf vult: iemands diensten (rooster/agenda.ts) en zijn beurten in de storingsdienst (tickets/dienstagenda.ts). */
type Eigen = "rooster" | "oproep";
/** Bijwerken van een agenda van een andere dienst. Gezet door bijhouden/index.ts. */
export const dienstAgenda = { werkBij: async (_agenda: number): Promise<void> => {} };
/** Wat erin staat, als iCal. Elk onderdeel zet hier zijn eigen neer. */
export const dienstBronnen: Record<Eigen, (wie: number) => string> = { rooster: () => exportIcs([]), oproep: () => exportIcs([]) };
export const REGIOS = ["noord", "midden", "zuid"] as const;
interface Volg { calendar_id: number; user_id: number; soort: Soort; bron: string; hash: string; gelukt: number | null; volgende: number; fout: string | null }

const UUR = 36e5, DAG = 864e5, MAX = 30;
const bad = (message: string, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const blocked = () => runtime.featuresBlocked() ?? (runtime.featureMissing(VOLGEN_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null);
const zeg = (userId: number, tekst: string) => vertaalBericht(taalVoor(userId), tekst, { los: true });

registreerSoort({ id: "agenda.verjaardag", onderdeel: "agenda", naam: "Iemand is jarig", uitleg: "Op de dag zelf, voor de verjaardagen in je contacten.", opties: ["tijd"], standaard: { tijd: "09:00" }, direct: true });

// ───────── Wat erin staat ─────────

const afspraak = (id: string, title: string, start: number, dagen = 1, description: string | null = null): EventRow =>
  ({ id: 0, uid: id, calendar_id: 0, title, description, location: null, start, end: start + dagen * DAG, all_day: 1, tz: null, rrule: null, exdates: "[]", reminder_min: null, updated: 0 });

/** Eerste paasdag (rekenwijze van Gauss, zoals Meeus hem opschreef). */
export function pasen(jaar: number): number {
  const a = jaar % 19, b = Math.floor(jaar / 100), c = jaar % 100, d = Math.floor(b / 4), e = b % 4, g = Math.floor((8 * b + 13) / 25), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
  return Date.UTC(jaar, Math.floor(n / 31) - 1, (n % 31) + 1);
}
export function feestdagen(jaar: number): [naam: string, dag: number][] {
  const p = pasen(jaar), koning = Date.UTC(jaar, 3, 27);
  return [["Nieuwjaarsdag", Date.UTC(jaar, 0, 1)], ["Goede Vrijdag", p - 2 * DAG], ["Eerste paasdag", p], ["Tweede paasdag", p + DAG],
    ["Koningsdag", new Date(koning).getUTCDay() === 0 ? koning - DAG : koning], ["Bevrijdingsdag", Date.UTC(jaar, 4, 5)], ["Hemelvaartsdag", p + 39 * DAG],
    ["Eerste pinksterdag", p + 49 * DAG], ["Tweede pinksterdag", p + 50 * DAG], ["Eerste kerstdag", Date.UTC(jaar, 11, 25)], ["Tweede kerstdag", Date.UTC(jaar, 11, 26)]];
}

export interface Jarige { id: string; naam: string; jaar: number; maand: number; dag: number }
export function jarigen(userId: number): Jarige[] {
  return (db.prepare(`SELECT id, name, vcard FROM contacts c WHERE ${contactAccessSql("c")} AND vcard LIKE '%BDAY%' ORDER BY id`).all(userId, userId) as { id: string; name: string; vcard: string }[]).flatMap((c) => {
    const v = detailsVan(c.vcard).verjaardag;
    return v ? [{ id: c.id, naam: c.name, jaar: v.startsWith("--") ? 0 : Number(v.slice(0, 4)), maand: Number(v.slice(-5, -3)), dag: Number(v.slice(-2)) }] : [];
  });
}
/** 29 februari vieren we in een gewoon jaar op de 28e. */
export const feest = (j: Jarige, jaar: number) => { const d = Date.UTC(jaar, j.maand - 1, j.dag); return new Date(d).getUTCMonth() === j.maand - 1 ? d : Date.UTC(jaar, j.maand, 0); };
export const jarig = (userId: number, j: Jarige, jaar: number) => (j.jaar && jaar > j.jaar ? zeg(userId, `${j.naam} wordt ${jaar - j.jaar}`) : zeg(userId, `Verjaardag van ${j.naam}`));

interface Vakanties { content?: { vacations?: { type?: string; regions?: { region?: string; startdate?: string; enddate?: string }[] }[] }[] }
/** Aan te passen door tests. */
export const bronnen = { vakanties: "https://opendata.rijksoverheid.nl/v1/infotypes/schoolholidays?output=json" };
/** De bron geeft tijdstippen in wereldtijd (middernacht in Nederland is 22 of 23 uur de dag ervoor); wij willen de Nederlandse dag. */
const nlDag = (s: string) => { const d = new Date(s); return Number.isNaN(d.getTime()) ? NaN : Date.parse(d.toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" }) + "T00:00:00Z"); };
export function vakantiesUit(json: string, regio: string): EventRow[] {
  let alles: Vakanties[]; try { const j = JSON.parse(json); alles = Array.isArray(j) ? j : [j]; } catch { throw bad("De Rijksoverheid gaf geen leesbaar antwoord"); }
  const uit = new Map<string, EventRow>();
  for (const v of alles.flatMap((d) => d.content ?? []).flatMap((c) => c.vacations ?? [])) for (const r of v.regions ?? []) {
    const waar = (r.region ?? "").trim().toLowerCase(), van = nlDag(r.startdate ?? ""), tot = nlDag(r.enddate ?? ""), naam = (v.type ?? "").trim();
    if (waar !== regio && waar !== "heel nederland" || !naam || !(tot >= van) || tot - van > 100 * DAG) continue;
    uit.set(`${naam}-${van}`, afspraak(`${naam}-${van}`, naam, van, (tot - van) / DAG + 1));
  }
  if (!uit.size) throw bad("De Rijksoverheid gaf geen schoolvakanties terug");
  return [...uit.values()].sort((a, b) => a.start - b.start);
}

async function inhoud(v: Volg, nu: number): Promise<string> {
  const jaar = new Date(nu).getUTCFullYear(), jaren = [jaar - 1, jaar, jaar + 1, jaar + 2];
  if (v.soort === "feestdagen") return exportIcs(jaren.flatMap(feestdagen).map(([naam, dag]) => afspraak(`${naam}-${dag}`, zeg(v.user_id, naam), dag)));
  if (v.soort === "verjaardagen") return exportIcs(jarigen(v.user_id).flatMap((j) => jaren.map((y) => afspraak(`${j.id}-${y}`, jarig(v.user_id, j, y), feest(j, y)))));
  if (v.soort === "rooster" || v.soort === "oproep") return dienstBronnen[v.soort](v.user_id);
  if (v.soort === "vakanties") {
    const r = await haalOp(bronnen.vakanties, { accept: "application/json" });
    if (r.status !== 200) throw bad("De schoolvakanties zijn nu niet op te halen bij de Rijksoverheid");
    return exportIcs(vakantiesUit(r.tekst, v.bron).map((e) => ({ ...e, title: zeg(v.user_id, e.title) })));
  }
  const r = await haalOp(v.bron, { accept: "text/calendar, text/plain;q=0.5, */*;q=0.1" });
  if (r.status === 401 || r.status === 403) throw bad("Deze agenda is afgeschermd. Vraag om een adres dat iedereen mag volgen.");
  if (r.status === 404 || r.status === 410) throw bad("Op dit adres staat geen agenda (meer)");
  if (r.status !== 200) throw bad("Deze agenda is nu niet op te halen");
  if (!/^\s*\uFEFF?BEGIN:VCALENDAR/i.test(r.tekst)) throw bad(/html/i.test(r.type) || /^\s*</.test(r.tekst) ? "Dit is een webpagina en geen agenda. Zoek op die pagina naar een link met iCal, .ics of abonneren." : "Op dit adres staat geen agenda");
  return r.tekst;
}

// ───────── Bijwerken ─────────

const zonderStempel = (ics: string) => ics.replace(/^DTSTAMP[:;].*(?:\r?\n[ \t].*)*\r?\n/gim, "");
/** Haalt de bron op en werkt de agenda bij. Lukt het niet, dan blijft staan wat er stond. */
export async function werkBij(id: number, nu = Date.now()): Promise<void> {
  const v = db.prepare("SELECT * FROM agenda_volgen WHERE calendar_id = ?").get(id) as Volg | undefined; if (!v) return;
  if (v.soort === "dienst") return dienstAgenda.werkBij(id);
  const elke = v.soort === "adres" ? 2 * UUR : v.soort === "vakanties" ? 7 * DAG : DAG;
  try {
    const ics = await inhoud(v, nu), hash = crypto.createHash("sha256").update(zonderStempel(ics)).digest("hex");
    db.transaction(() => {
      if (!db.prepare("SELECT 1 FROM agenda_volgen WHERE calendar_id = ?").get(id)) return; // intussen gestopt
      if (hash !== v.hash) {
        if ((ics.match(/^BEGIN:VEVENT/gim) ?? []).length > 10_000) throw bad("Deze agenda heeft te veel afspraken om te volgen");
        const gezien = new Set<string>();
        importIcs(ics, id, v.user_id, { volgt: { voor: ["volg", id, ":"].join(""), gezien } });
        for (const e of db.prepare("SELECT id, uid FROM events WHERE calendar_id = ?").all(id) as { id: number; uid: string }[]) if (!gezien.has(e.uid)) db.prepare("DELETE FROM events WHERE id = ?").run(e.id);
      }
      db.prepare("UPDATE agenda_volgen SET hash = ?, gelukt = ?, volgende = ?, fout = NULL WHERE calendar_id = ?").run(hash, nu, nu + elke, id);
    })();
  } catch (e) {
    if (isNotLeader(e)) return;
    const tekst = (e as { statusCode?: number }).statusCode ? (e as Error).message : "Deze agenda is niet te lezen";
    if (!(e as { statusCode?: number }).statusCode) console.error("agenda volgen:", (e as Error).message);
    db.prepare("UPDATE agenda_volgen SET fout = ?, volgende = ? WHERE calendar_id = ?").run(tekst, nu + 2 * UUR, id);
  }
}

const KLEUR: Record<Exclude<Soort, "dienst">, string> = { adres: "#7a4fa3", vakanties: "#8a5a00", feestdagen: "#a73528", verjaardagen: "#b0406f", rooster: "#1f6fb2", oproep: "#a8480f" };
const NAAM: Record<Exclude<Soort, "adres" | "dienst">, string> = { vakanties: "Schoolvakanties", feestdagen: "Feestdagen", verjaardagen: "Verjaardagen", rooster: "Rooster", oproep: "Storingsdienst" };
const UIT = { verjaardagen: "verjaardagen_uit:", rooster: "rooster_uit:", oproep: "oproep_uit:" }, uitNaam = (userId: number, soort: keyof typeof UIT = "verjaardagen") => UIT[soort] + String(userId);
function maak(userId: number, soort: Exclude<Soort, "dienst">, naam: string, bron = "", kleur = KLEUR[soort]): number {
  return db.transaction(() => {
    const id = Number(db.prepare("INSERT INTO calendars (name, color, user_id) VALUES (?, ?, ?)").run(naam, kleur, userId).lastInsertRowid);
    db.prepare("INSERT INTO agenda_volgen (calendar_id, user_id, soort, bron, gemaakt) VALUES (?, ?, ?, ?, ?)").run(id, userId, soort, bron, Date.now());
    return id;
  })();
}
const heeft = (userId: number, soort: Soort, bron = "") => db.prepare("SELECT calendar_id FROM agenda_volgen WHERE user_id = ? AND soort = ? AND bron = ?").pluck().get(userId, soort, bron) as number | undefined;

/** De agenda met iemands diensten of beurten: het nummer, als hij er is. */
export const heeftVanzelf = (userId: number, soort: Eigen) => heeft(userId, soort);
/** Deze agenda's bij de eerstvolgende ronde. */
export const roosterStraks = (wie: number[]) => db.transaction(() => { for (const id of wie) db.prepare("UPDATE agenda_volgen SET volgende = 0 WHERE user_id = ? AND soort = 'rooster'").run(id); })();
/** Maakt hem. Haalde iemand hem zelf weg, dan alleen als die het nu weer vraagt (`toch`). */
export function volgVanzelf(userId: number, soort: Eigen, toch = false): number | null {
  if (toch) db.prepare("DELETE FROM settings WHERE key = ?").run(uitNaam(userId, soort));
  return heeft(userId, soort) ?? (blocked() || getSetting(uitNaam(userId, soort)) === "1" ? null : maak(userId, soort, zeg(userId, NAAM[soort])));
}
export function stopVanzelf(userId: number, soort: Eigen) {
  const id = heeft(userId, soort); setSetting(uitNaam(userId, soort), "1"); if (id) db.prepare("DELETE FROM calendars WHERE id = ? AND user_id = ?").run(id, userId);
}

/** Vlak voor het verwijderen: haal je je verjaardagen of je diensten weg, dan komen ze niet vanzelf terug. */
export function stoptVolgen(calendarId: unknown) {
  const v = db.prepare("SELECT user_id, soort FROM agenda_volgen WHERE calendar_id = ?").get(calendarId) as Pick<Volg, "user_id" | "soort"> | undefined;
  if (v?.soort === "verjaardagen" || v?.soort === "rooster" || v?.soort === "oproep") setSetting(uitNaam(v.user_id, v.soort), "1");
}

const contactStand = new Map<number, string>();
/** Contacten gewijzigd? Dan de verjaardagen bijwerken, en de eerste keer dat er een verjaardag bij staat de agenda maken. */
async function verjaardagenRonde(nu: number) {
  for (const u of listUsers()) {
    if (u.status !== "active") continue;
    const stand = JSON.stringify([db.prepare(`SELECT COUNT(*) AS n, MAX(updated) AS u, SUM(revision) AS r FROM contacts c WHERE ${contactAccessSql("c")}`).get(u.id, u.id), taalVoor(u.id)]);
    if (contactStand.get(u.id) !== stand) {
      let id = heeft(u.id, "verjaardagen");
      if (!id && getSetting(uitNaam(u.id)) !== "1" && jarigen(u.id).length) id = maak(u.id, "verjaardagen", zeg(u.id, NAAM.verjaardagen));
      if (id) await werkBij(id, nu);
      contactStand.set(u.id, stand);
    }
    const i = lees(u.id), k = keuze(i, meldSoort("agenda.verjaardag")!);
    if (!(k.telefoon || k.computer || k.lijst) || !isTijd(i, k.tijd, nu)) continue;
    const vandaag = wandDag(nu, i.tz), jaar = new Date(vandaag).getUTCFullYear();
    for (const j of jarigen(u.id)) if (feest(j, jaar) === vandaag)
      meld(u.id, "agenda.verjaardag", { titel: jarig(u.id, j, jaar), tekst: zeg(u.id, "Vandaag jarig"), link: "contacten", sleutel: `verjaardag:${j.id}:${jaar}`, vertaald: true }, nu);
  }
}

let bezig = false;
export async function volgRonde(nu = Date.now()) {
  if (bezig || !runtime.isLeader() || blocked()) return;
  bezig = true;
  try {
    await verjaardagenRonde(nu);
    for (const id of db.prepare("SELECT calendar_id FROM agenda_volgen WHERE volgende <= ? ORDER BY volgende LIMIT 10").pluck().all(nu) as number[]) await werkBij(id, nu);
  } finally { bezig = false; }
}

/** Voor de lijst met agenda's: wat deze agenda volgt. Het adres zelf kan geheim zijn; daarvan alleen de naam van de site. */
export function volgtVan(ids: number[]) {
  const rijen = db.prepare("SELECT * FROM agenda_volgen").all() as Volg[], per = new Map(rijen.map((v) => [v.calendar_id, v]));
  const site = (b: string) => { try { return new URL(b).hostname; } catch { return b; } };
  const dienst = db.prepare("SELECT k.naam FROM bijhouden_plek p JOIN koppelingen k ON k.id = p.koppeling_id WHERE p.soort = 'agenda' AND p.doel = ?").pluck();
  const bron = (v: Volg) => (v.soort === "adres" ? site(v.bron) : v.soort === "dienst" ? (dienst.get(v.calendar_id) as string | undefined) ?? "" : v.bron);
  return new Map(ids.flatMap((id) => { const v = per.get(id); return v ? [[id, { soort: v.soort, bron: bron(v), gelukt: v.gelukt, fout: v.fout }] as const] : []; }));
}

export function volgenRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req) => { const why = blocked(); if (why && req.method !== "GET") throw bad(why, 409); });
  app.post<{ Body: { soort: (typeof SOORTEN)[number]; bron?: string; naam?: string } }>("/api/agenda-volgen", { schema: { body: object({ soort: { enum: [...SOORTEN] }, bron: string(2000), naam: string(120) }, ["soort"]) } }, async (req) => {
    const me = uid(req), { soort } = req.body; let bron = (req.body.bron ?? "").trim();
    if ((db.prepare("SELECT COUNT(*) FROM agenda_volgen WHERE user_id = ? AND soort <> 'dienst'").pluck().get(me) as number) >= MAX) throw bad(`Je kunt hooguit ${MAX} agenda's volgen`);
    if (soort === "adres") bron = veiligAdres(bron).href;
    else if (soort === "vakanties") { if (!(REGIOS as readonly string[]).includes(bron)) throw bad("Kies je regio"); }
    else bron = "";
    if (heeft(me, soort, bron)) throw bad("Deze agenda volg je al", 409);
    const id = maak(me, soort, req.body.naam?.trim() || (soort === "adres" ? new URL(bron).hostname : zeg(me, NAAM[soort])), bron);
    if (soort === "verjaardagen") db.prepare("DELETE FROM settings WHERE key = ?").run(uitNaam(me));
    await werkBij(id);
    // Lukt het de eerste keer niet, dan is het adres waarschijnlijk fout: niets bewaren, wel zeggen wat er is.
    const fout = db.prepare("SELECT fout FROM agenda_volgen WHERE calendar_id = ?").pluck().get(id) as string | null;
    if (fout) { db.prepare("DELETE FROM calendars WHERE id = ? AND user_id = ?").run(id, me); throw bad(fout); }
    plaatsNieuw(req, me, "agenda", id);
    return { ok: true, id, afspraken: db.prepare("SELECT COUNT(*) FROM events WHERE calendar_id = ?").pluck().get(id) as number };
  });
  app.post<{ Params: { id: string } }>("/api/agenda-volgen/:id/nu", async (req, reply) => {
    if (!db.prepare("SELECT 1 FROM agenda_volgen WHERE calendar_id = ? AND user_id = ?").get(req.params.id, uid(req))) return reply.code(404).send({ error: "Niet gevonden" });
    await werkBij(Number(req.params.id));
    return volgtVan([Number(req.params.id)]).get(Number(req.params.id));
  });
}
