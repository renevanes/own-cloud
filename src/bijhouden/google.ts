/**
 * Agenda's, contacten en taken uit Google lezen (Calendar API v3, People API v1, Tasks API v1). Iemand logt in bij
 * Google met dezelfde app als voor Drive (gdrive/google.ts). We vragen alleen leesrechten; wie een vinkje weghaalt, krijgt de rest.
 *
 * Google zegt of er iets veranderde. Is dat zo, dan lezen we de hele lijst: dat zijn een paar verzoeken, en dan klopt alles ook als er iets
 * verschoof tussen een reeks en een losse keer. index.ts schrijft alleen wat echt anders is.
 */
import ICAL from "ical.js";
import { exportIcs } from "../calendar/ics.js";
import { bekendeZone, STANDAARD, tijdstip } from "../calendar/tijdzone.js";
import type { EventRow } from "../calendar/recurrence.js";
import { MAX_FOTO } from "../contacten/foto.js";
import type { Details, Soort as Label } from "../contacten/kaart.js";
import { GOOGLE, GOOGLE_APP, VRAAG } from "../gdrive/google.js";
import { DaarWeg, Later, netwerk, wachttijd } from "../gdrive/lezer.js";
import { runtime } from "../cluster/runtime.js";
import { fout, registreerKoppeling, type Koppeling, type Velden } from "../koppelingen/basis.js";
import { AGENDA_OUD, GOOGLE_VRAAGT, RECHTEN } from "../koppelingen/googlerechten.js";
import { KNOP_FEATURE, viaDienst } from "../koppelingen/viadienst.js";
import { platteTekst } from "../platteTekst.js";
import { haalOp } from "../veiligophalen.js";
import { bijToegang, registreerLezer, type Lezer, type Plek, type Stand, type Stuk } from "./lezer.js";
import { versieVan } from "./versie.js";

const WIE = "Google", MB = 1024 ** 2;
/** De plek waar we gebleven waren geldt niet meer: alles opnieuw lezen. */
class Verlopen extends Error {}

/** Wat we lezen, en hoe de API daarvoor bij Google heet. */
const API = { agenda: "Google Calendar API", contacten: "People API", taken: "Google Tasks API" } as const;
type Wat = keyof typeof API;
const ALLE = Object.keys(API) as Wat[];
const heet = (adres: string) => API[adres.includes("/calendar/v3/") ? "agenda" : adres.includes("/tasks/v1/") ? "taken" : "contacten"];
const kreeg = (k: Koppeling) => (k.velden._mag ?? "").split(" ");
const mag = (k: Koppeling, wat: Wat) => RECHTEN[wat].every((r) => kreeg(k).includes(r)) || (wat === "agenda" && kreeg(k).includes(AGENDA_OUD));
/** Een server met een oudere versie kent de kleinere rechten voor de agenda nog niet. */
const vraagt = () => (runtime.featureMissing(KNOP_FEATURE) ? ["openid", "email", AGENDA_OUD, ...RECHTEN.contacten, ...RECHTEN.taken].join(" ") : GOOGLE_VRAAGT);

/** Welke rechten iemand gaf, en welk account het is. Dat komt rechtstreeks van Google, over een beveiligde verbinding. */
function onthoud(t: { scope?: string; id_token?: string }): Velden {
  let mail = ""; try { mail = String((JSON.parse(Buffer.from(t.id_token!.split(".")[1], "base64url").toString("utf8")) as { email?: string }).email ?? "").toLowerCase(); } catch { /* bij het vernieuwen komt dat niet altijd mee */ }
  return { ...(t.scope ? { _mag: t.scope } : {}), ...(mail ? { _mail: mail } : {}) };
}
registreerKoppeling({
  ...GOOGLE_APP, id: "google-agenda", soort: "agenda", naam: "Google", alleenJij: true, functie: "google-agenda-v1", deels: true, knop: true,
  uitleg: "Je agenda's, contacten en taken van Google komen vanzelf in je cloud. In Google verandert er niets. Je geeft alleen toestemming om te lezen.",
  hosts: () => [GOOGLE.basis, GOOGLE.mensen, GOOGLE.taken].map((u) => new URL(u).hostname), kop: (v) => ({ Authorization: `Bearer ${v._toegang}` }),
  oauth: () => ({ aanmelden: GOOGLE.aanmelden, token: GOOGLE.token, intrekken: GOOGLE.intrekken, extra: { scope: vraagt(), ...VRAAG }, onthoud }),
  test: async (k) => {
    const wat = ALLE.filter((w) => mag(k, w)); if (!wat.length) throw fout("Google gaf geen toestemming om iets te lezen. Meld je opnieuw aan en laat de vinkjes aan staan.");
    if (!mag(k, "agenda") && RECHTEN.agenda.some((r) => kreeg(k).includes(r))) throw fout("Voor je agenda's horen twee vinkjes bij elkaar. Meld je opnieuw aan en laat ze allebei aan staan, of zet ze allebei uit.");
    for (const w of wat) await PROEF[w](k);
    return ["Google", k.velden._mail].filter(Boolean).join(", ");
  },
  klaar: (userId, id) => bijToegang.klaar(userId, id),
});

/** Wat Google zegt als een API nog uit staat. */
const staatUit = (tekst: string) => /accessNotConfigured|SERVICE_DISABLED/.test(tekst);
async function vraag<T>(k: Koppeling, adres: string, zoek: Record<string, string>): Promise<T> {
  let r; try { r = await k.haal(`${adres}?${new URLSearchParams(zoek)}`, { max: 48 * MB, tijd: 60_000 }); } catch (e) { throw netwerk(e, WIE); }
  if (r.ok) return r.json<T>();
  if (r.status === 429 || r.status >= 500 || (r.status === 403 && /rateLimitExceeded|quotaExceeded|RATE_LIMIT_EXCEEDED/i.test(r.tekst))) throw new Later(wachttijd(r.kop), WIE);
  if (r.status === 410 || (r.status === 400 && zoek.syncToken)) throw new Verlopen();
  if (r.status === 404) throw new DaarWeg();
  if (r.status === 401) throw fout("De aanmelding geldt niet meer. Meld je opnieuw aan.", 401);
  throw fout(staatUit(r.tekst) && viaDienst(k.velden) ? "Je aanbieder moet dit bij Google nog aanzetten. Vraag het daar na." : staatUit(r.tekst) ? `Bij Google staat dit nog uit: ${heet(adres)}. Zet het aan in het project bij Google Cloud en meld je dan opnieuw aan.` : r.status === 403 ? "Google laat dit niet toe." : `Google gaf een fout (${r.status}).`, 400);
}
/** Alle bladen achter elkaar. */
async function bladen<T extends { nextPageToken?: string }>(k: Koppeling, adres: string, zoek: Record<string, string>, doe: (blad: T) => void): Promise<T> {
  let blad: T, token = "", n = 0;
  do { blad = await vraag<T>(k, adres, { ...zoek, ...(token ? { pageToken: token } : {}) }); doe(blad); token = blad.nextPageToken ?? ""; } while (token && ++n < 500);
  return blad;
}
async function* stapels<T>(ids: string[], maak: (id: string) => T, per = 100): AsyncGenerator<T[]> { for (let i = 0; i < ids.length; i += per) yield ids.slice(i, i + per).map(maak); }
/** Alles is al binnen: alleen nog geven wat gevraagd wordt. */
const uitGeheugen = (alles: Map<string, Omit<Stuk, "id" | "versie">>, merk: string | null, versies = new Map([...alles].map(([id, s]) => [id, versieVan(s)]))): Stand =>
  ({ merk, alles: versies, haal: (ids) => stapels(ids, (id) => ({ id, versie: versies.get(id)!, ...alles.get(id)! })) });

// ───────── Agenda's ─────────

interface Moment { date?: string; dateTime?: string; timeZone?: string }
interface Herinnering { method?: string; minutes?: number }
interface Afspraak { id: string; iCalUID?: string; status?: string; summary?: string; description?: string; location?: string; start?: Moment; end?: Moment; recurrence?: string[]; recurringEventId?: string; originalStartTime?: Moment; eventType?: string
  reminders?: { useDefault?: boolean; overrides?: Herinnering[] }; attendees?: { self?: boolean; responseStatus?: string }[] }
interface Blad { items?: Afspraak[]; nextPageToken?: string; nextSyncToken?: string; timeZone?: string; defaultReminders?: Herinnering[] }

const moment = (m?: Moment) => (m?.date ? Date.parse(`${m.date}T00:00:00Z`) : Date.parse(m?.dateTime ?? ""));
const melding = (l?: Herinnering[]) => { const m = (l ?? []).filter((h) => h.method === "popup" && Number.isInteger(h.minutes)).map((h) => h.minutes!); return m.length ? Math.min(...m) : null; };
/** Dagen die van een reeks zijn overgeslagen: "EXDATE;TZID=Europe/Amsterdam:20260108T100000". */
function overgeslagen(regel: string, tz: string): number[] {
  try { const p = ICAL.Property.fromString(regel); return (p.getValues() as InstanceType<typeof ICAL.Time>[]).map((t) => tijdstip(p, t, tz)).filter(Number.isFinite); } catch { return []; }
}
/** Een reeks met alle keren die apart gewijzigd zijn, als één iCal-tekst per reeks. Wat iemand afsloeg, en de werkplek van de dag, laten we weg. */
export function reeksen(items: Afspraak[], zone: string, standaard: Herinnering[] = []): Map<string, EventRow[]> {
  const uit = new Map<string, EventRow[]>(), uidVan = new Map(items.map((e) => [e.id, (e.iCalUID ?? e.id).replace(/#/g, "_")]));
  const rij = (e: Afspraak, uid: string): EventRow | null => {
    const start = moment(e.start), eind = moment(e.end), heel = !!e.start?.date; if (!Number.isFinite(start)) return null;
    const tz = heel ? null : bekendeZone(e.start?.timeZone) ?? zone, regels = e.recurrence ?? [], om = e.description ?? "";
    return { id: 0, uid, calendar_id: 0, title: e.summary?.trim() || "(zonder titel)", description: (/<[a-z/][^>]*>/i.test(om) ? platteTekst(om) : om) || null, location: e.location || null, start, end: Number.isFinite(eind) ? eind : start + (heel ? 864e5 : 36e5), all_day: heel ? 1 : 0, tz,
      rrule: regels.find((r) => /^RRULE:/i.test(r))?.slice(6) ?? null, exdates: JSON.stringify(regels.filter((r) => /^EXDATE[;:]/i.test(r)).flatMap((r) => overgeslagen(r, tz ?? zone))), reminder_min: e.reminders?.useDefault ? melding(standaard) : melding(e.reminders?.overrides), updated: 0 };
  };
  const nee = (e: Afspraak) => e.status === "cancelled" || e.eventType === "workingLocation" || !!e.attendees?.some((a) => a.self && a.responseStatus === "declined");
  for (const e of items) if (!e.recurringEventId && !nee(e)) { const uid = uidVan.get(e.id)!, r = rij(e, uid); if (r) uit.set(uid, [r]); }
  for (const e of items) if (e.recurringEventId) {
    const wanneer = moment(e.originalStartTime), uid = uidVan.get(e.recurringEventId) ?? uidVan.get(e.id)!, bij = uit.get(uid); if (!Number.isFinite(wanneer)) continue;
    if (nee(e)) { if (bij?.[0].rrule) bij[0].exdates = JSON.stringify([...JSON.parse(bij[0].exdates) as number[], wanneer]); continue; }
    // Van een reeks waar je maar voor één keer bij bent, is de reeks zelf er niet.
    const r = rij({ ...e, recurrence: undefined }, `${uid}#${wanneer}`); if (r) uit.set(uid, [...(bij ?? []), r]);
  }
  return uit;
}

const WAT_AGENDA = "id,iCalUID,status,summary,description,location,start,end,recurrence,recurringEventId,originalStartTime,eventType,reminders,attendees(self,responseStatus)";
async function agenda(k: Koppeling, id: string, merk: string | null): Promise<Stand | null> {
  const adres = `${GOOGLE.basis}/calendar/v3/calendars/${encodeURIComponent(id)}/events`, zoek = { maxResults: "2500", maxAttendees: "1", singleEvents: "false", showDeleted: "false", fields: ["nextPageToken,nextSyncToken,timeZone,defaultReminders,items(", WAT_AGENDA, ")"].join("") };
  if (merk) try { const r = await vraag<Blad>(k, adres, { ...zoek, syncToken: merk }); if (!r.items?.length && !r.nextPageToken) return null; } catch (e) { if (!(e instanceof Verlopen)) throw e; }
  const items: Afspraak[] = [], laatste = await bladen<Blad>(k, adres, zoek, (b) => { items.push(...b.items ?? []); });
  const alles = reeksen(items, bekendeZone(laatste.timeZone) ?? STANDAARD, laatste.defaultReminders);
  const versies = new Map([...alles].map(([uid, r]) => [uid, versieVan(r)]));
  return { merk: laatste.nextSyncToken ?? null, alles: versies, haal: (ids) => stapels(ids, (uid) => ({ id: uid, versie: versies.get(uid)!, ics: exportIcs(alles.get(uid)!) }), 50) };
}

// ───────── Taken ─────────

interface Taak { id: string; title?: string; notes?: string; status?: string; due?: string; completed?: string; updated?: string; deleted?: boolean }
async function taken(k: Koppeling, id: string, merk: string | null): Promise<Stand | null> {
  const adres = `${GOOGLE.taken}/tasks/v1/lists/${encodeURIComponent(id)}/tasks`, zoek = { showCompleted: "true", showHidden: "true", showDeleted: "true" };
  if (merk && !(await vraag<{ items?: Taak[] }>(k, adres, { ...zoek, updatedMin: new Date(Date.parse(merk) + 1).toISOString(), maxResults: "1" })).items?.length) return null;
  const alles = new Map<string, Omit<Stuk, "id" | "versie">>(); let laatst = "";
  await bladen<{ items?: Taak[]; nextPageToken?: string }>(k, adres, { ...zoek, maxResults: "100" }, (b) => { for (const t of b.items ?? []) {
    if ((t.updated ?? "") > laatst) laatst = t.updated!;
    // Een lege regel onderaan de lijst is bij Google ook een taak.
    if (!t.deleted && t.title?.trim()) alles.set(t.id, { taak: { titel: t.title.replace(/\s+/g, " ").trim().slice(0, 500), notitie: (t.notes ?? "").replace(/\r\n/g, "\n").slice(0, 20_000), datum: /^\d{4}-\d\d-\d\d/.exec(t.due ?? "")?.[0] ?? null, klaar: t.status === "completed" ? Date.parse(t.completed ?? t.updated ?? "") || 1 : null } });
  } });
  return uitGeheugen(alles, laatst || null);
}

// ───────── Contacten ─────────

interface Veld { value?: string; type?: string; metadata?: { primary?: boolean } }
interface Mens { resourceName: string; metadata?: { deleted?: boolean; sources?: { type?: string; id?: string }[] }; names?: { displayName?: string; unstructuredName?: string }[]; emailAddresses?: Veld[]; phoneNumbers?: Veld[]; biographies?: Veld[]; organizations?: { name?: string }[]
  birthdays?: { date?: { year?: number; month?: number; day?: number } }[]; addresses?: { type?: string; poBox?: string; streetAddress?: string; extendedAddress?: string; city?: string; region?: string; postalCode?: string; country?: string }[]
  memberships?: { contactGroupMembership?: { contactGroupResourceName?: string } }[]; photos?: { url?: string; default?: boolean; metadata?: { source?: { type?: string } } }[] }
const label = (t?: string): Label => (/mobile/i.test(t ?? "") ? "cell" : /^work/i.test(t ?? "") ? "work" : /^home/i.test(t ?? "") ? "home" : "");
const waarden = (l?: Veld[]) => (l ?? []).filter((v) => v.value?.trim()).map((v) => ({ waarde: v.value!.trim(), soort: label(v.type) }));
const twee = (n: number) => String(n).padStart(2, "0");
/** Hetzelfde nummer als op een Android-telefoon met dit account, zodat een contact dat al van de telefoon kwam niet dubbel komt. */
const nummer = (m: Mens) => { const id = m.metadata?.sources?.find((s) => s.type === "CONTACT")?.id, n = /^people\/c(\d+)$/.exec(m.resourceName)?.[1]; return `s:${id ?? (n ? BigInt(n).toString(16) : m.resourceName)}`; };
function contactVan(m: Mens, groepen: Map<string, string>): { naam: string; details: Details } {
  const emails = waarden(m.emailAddresses), phones = waarden(m.phoneNumbers), bedrijf = m.organizations?.find((o) => o.name)?.name ?? "", d = m.birthdays?.find((b) => b.date?.month && b.date.day)?.date;
  return { naam: (m.names?.[0]?.displayName ?? m.names?.[0]?.unstructuredName ?? "").trim() || bedrijf || emails[0]?.waarde || phones[0]?.waarde || "", details: {
    emails, phones, bedrijf, notitie: m.biographies?.[0]?.value ?? "", verjaardag: d ? `${d.year ? String(d.year).padStart(4, "0") : "-"}-${twee(d.month!)}-${twee(d.day!)}` : "",
    adressen: (m.addresses ?? []).map((a) => ({ postbus: a.poBox ?? "", extra: a.extendedAddress ?? "", straat: a.streetAddress ?? "", plaats: a.city ?? "", regio: a.region ?? "", postcode: a.postalCode ?? "", land: a.country ?? "", soort: label(a.type) })),
    groepen: (m.memberships ?? []).flatMap((x) => groepen.get(x.contactGroupMembership?.contactGroupResourceName ?? "") ?? []),
  } };
}
/** Alleen een foto die iemand zelf bij het contact zette, van de plek waar Google die bewaart. */
const fotoAdres = (m: Mens) => { const f = m.photos?.find((p) => p.url && !p.default && p.metadata?.source?.type !== "PROFILE"); if (!f) return ""; const u = new URL(f.url!); return /\.(?:googleusercontent|google)\.com$/.test(u.hostname) || u.origin === new URL(GOOGLE.mensen).origin ? f.url!.replace(/=s\d+(-[a-z-]*)?$/, "=s360") : ""; };
async function foto(adres: string): Promise<string | undefined> {
  if (adres) try { const r = await haalOp(adres, { accept: "image/*", max: MB, tijd: 15_000 }), b = r.data.toString("base64"); if (r.status === 200 && b.length <= MAX_FOTO && /^(?:\/9j\/|iVBORw0KGgo)/.test(b)) return b; } catch { /* dan zonder foto */ }
}

const WAT_MENS = "names,emailAddresses,phoneNumbers,addresses,birthdays,organizations,biographies,memberships,photos,metadata";
interface Mensen { connections?: Mens[]; nextPageToken?: string; nextSyncToken?: string }
async function contacten(k: Koppeling, merk: string | null): Promise<Stand | null> {
  const adres = `${GOOGLE.mensen}/v1/people/me/connections`, zoek = { personFields: WAT_MENS, pageSize: "1000", requestSyncToken: "true" };
  if (merk) try { const r = await vraag<Mensen>(k, adres, { ...zoek, syncToken: merk }); if (!r.connections?.length && !r.nextPageToken) return null; } catch (e) { if (!(e instanceof Verlopen)) throw e; }
  const groepen = new Map<string, string>();
  await bladen<{ contactGroups?: { resourceName: string; name?: string; groupType?: string }[]; nextPageToken?: string }>(k, `${GOOGLE.mensen}/v1/contactGroups`, { pageSize: "1000" }, (b) => { for (const g of b.contactGroups ?? []) if (g.groupType === "USER_CONTACT_GROUP" && g.name) groepen.set(g.resourceName, g.name); });
  const alles = new Map<string, { contact: { naam: string; details: Details }; foto: string }>();
  const laatste = await bladen<Mensen>(k, adres, zoek, (b) => { for (const m of b.connections ?? []) if (!m.metadata?.deleted) { const contact = contactVan(m, groepen); if (contact.naam) alles.set(nummer(m), { contact, foto: fotoAdres(m) }); } });
  const versies = new Map([...alles].map(([id, c]) => [id, versieVan(c)]));
  return { merk: laatste.nextSyncToken ?? null, alles: versies, async *haal(ids) {
    for (let i = 0; i < ids.length; i += 25) yield Promise.all(ids.slice(i, i + 25).map(async (id) => { const c = alles.get(id)!; return { id, versie: versies.get(id)!, contact: { ...c.contact, foto: await foto(c.foto) } }; }));
  } };
}

// ───────── Alles bij elkaar ─────────

async function plekken(k: Koppeling): Promise<Plek[]> {
  const uit: Plek[] = [];
  if (mag(k, "agenda")) await bladen<{ items?: { id: string; summary?: string; summaryOverride?: string; backgroundColor?: string; accessRole?: string; primary?: boolean; selected?: boolean; deleted?: boolean }[]; nextPageToken?: string }>(k, `${GOOGLE.basis}/calendar/v3/users/me/calendarList`, { maxResults: "250", showHidden: "true" }, (b) => {
    for (const a of b.items ?? []) if (!a.deleted && a.accessRole !== "freeBusyReader") uit.push({ soort: "agenda", extern: a.id, naam: a.summaryOverride ?? a.summary ?? a.id, kleur: a.backgroundColor, vanAnder: a.accessRole !== "owner", voorstel: !!(a.primary || a.selected) });
  });
  if (mag(k, "taken")) { let eerste = true; await bladen<{ items?: { id: string; title?: string }[]; nextPageToken?: string }>(k, `${GOOGLE.taken}/tasks/v1/users/@me/lists`, { maxResults: "100" }, (b) => { for (const l of b.items ?? []) { uit.push({ soort: "taken", extern: l.id, naam: l.title ?? "Taken", voorstel: true, gewoon: eerste }); eerste = false; } }); }
  if (mag(k, "contacten")) uit.push({ soort: "contacten", extern: "contacten", naam: "Contacten", voorstel: true });
  return uit;
}
const google: Lezer = {
  naam: WIE, plekken, rekening: (k) => (k.velden._mail ? `com.google|${k.velden._mail}` : ""),
  lees: (k, p, merk) => (p.soort === "agenda" ? agenda(k, p.extern, merk) : p.soort === "taken" ? taken(k, p.extern, merk) : contacten(k, merk)),
};
registreerLezer("google-agenda", google);

/** Staat elke API aan? Het kleinste verzoek dat dat laat zien. */
const PROEF: Record<Wat, (k: Koppeling) => Promise<unknown>> = {
  agenda: (k) => vraag(k, `${GOOGLE.basis}/calendar/v3/users/me/calendarList`, { maxResults: "1" }),
  taken: (k) => vraag(k, `${GOOGLE.taken}/tasks/v1/users/@me/lists`, { maxResults: "1" }),
  contacten: (k) => vraag(k, `${GOOGLE.mensen}/v1/people/me/connections`, { personFields: "metadata", pageSize: "1" }),
};
