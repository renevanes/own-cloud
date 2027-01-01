/**
 * Agenda's, contacten en taken uit een Microsoft-account lezen (Microsoft Graph v1.0): Outlook en Hotmail thuis, of een account van je werk. We
 * vragen alleen leesrechten, en alleen op wat van jezelf is.
 *   https://learn.microsoft.com/en-us/graph/api/resources/event
 *   https://learn.microsoft.com/en-us/graph/api/resources/contact
 *   https://learn.microsoft.com/en-us/graph/api/todotask-delta
 *
 * Is er iets veranderd, dan lezen we de hele agenda of lijst, net als bij Google. Bij een reeks geeft Microsoft de losse keren die anders zijn of
 * vervallen alleen per reeks: één vraag voor elke reeks. Of dat nodig is, zien we aan `merk`.
 */
import { exportIcs } from "../calendar/ics.js";
import { bekendeZone, STANDAARD } from "../calendar/tijdzone.js";
import { utcToWall, wallToUtc, type EventRow } from "../calendar/recurrence.js";
import { MAX_FOTO } from "../contacten/foto.js";
import type { Adres, Details, Soort as Label } from "../contacten/kaart.js";
import { DaarWeg, Later, netwerk, wachttijd } from "../gdrive/lezer.js";
import { MICROSOFT, MICROSOFT_APP } from "../gdrive/onedrive.js";
import { fout, registreerKoppeling, type Koppeling } from "../koppelingen/basis.js";
import { platteTekst } from "../platteTekst.js";
import { bijToegang, registreerLezer, type Lezer, type Plek, type Stand, type Stuk } from "./lezer.js";
import { versieVan } from "./versie.js";

export const OUTLOOK_FEATURE = "outlook-v1";
const WIE = "Microsoft", MB = 1024 ** 2, DAG = 864e5, MAG = ["Calendars.Read", "Contacts.Read", "Tasks.Read"];
/** De plek waar we gebleven waren geldt niet meer: alles opnieuw lezen. */
class Verlopen extends Error {}
/** Dit account heeft het niet, of we mogen er niet bij. */
class Niet extends Error { constructor(readonly zin: string) { super(zin); } }

registreerKoppeling({
  ...MICROSOFT_APP, id: "outlook", soort: "agenda", naam: "Microsoft (Outlook en To Do)", alleenJij: true, functie: OUTLOOK_FEATURE,
  uitleg: "Je agenda's, contacten en taken van Outlook, Hotmail of je werk komen vanzelf in je cloud. Bij Microsoft verandert er niets. Je geeft alleen toestemming om te lezen.",
  hosts: () => [new URL(MICROSOFT.basis).hostname], kop: (v) => ({ Authorization: `Bearer ${v._toegang}` }),
  oauth: () => ({ aanmelden: MICROSOFT.aanmelden, apparaat: MICROSOFT.apparaat, token: MICROSOFT.token, extra: { scope: [...MAG.map((m) => `https://graph.microsoft.com/${m}`), "offline_access"].join(" ") } }),
  test: async (k) => {
    try { const w = (await vraag<{ owner?: { address?: string; name?: string } }>(k, "/me/calendar", { $select: "id,name,owner" })).owner; return `Outlook, ${w?.address || w?.name || ""}`.replace(/, $/, ""); }
    catch (e) { throw e instanceof Niet || e instanceof DaarWeg ? fout("Bij dit account hoort geen agenda van Microsoft.") : e; }
  },
  klaar: (userId, id) => bijToegang.klaar(userId, id),
});

// ───────── Vragen ─────────

const zoek = (o: Record<string, string>) => Object.entries(o).map(([n, w]) => `${n}=${encodeURIComponent(w)}`).join("&");
/** Tijden in UTC, en tekst zonder opmaak. */
const LIEVER = { Prefer: 'outlook.timezone="UTC", outlook.body-content-type="text"' };
/** Een pad over jezelf, of via het bedrijf over één persoon (bedrijfover/toegang.ts). */
const naarGraph = (k: Koppeling, pad: string) => `${MICROSOFT.basis}/v1.0${k.velden.gebruiker ? pad.replace(/^\/me\//, `/users/${encodeURIComponent(k.velden.gebruiker)}/`) : pad}`;
/** Een pad onder v1.0, of het hele adres van een volgend blad. Naar een ander adres dan Graph gaat het nooit (hosts). */
async function vraag<T>(k: Koppeling, pad: string, o: Record<string, string> = {}): Promise<T> {
  let r; try { r = await k.haal(pad.startsWith("/") ? `${naarGraph(k, pad)}${Object.keys(o).length ? `?${zoek(o)}` : ""}` : pad, { max: 48 * MB, tijd: 60_000, kop: LIEVER }); } catch (e) { throw netwerk(e, WIE); }
  if (r.ok) return r.json<T>();
  let code = ""; try { code = (JSON.parse(r.tekst) as { error?: { code?: string } }).error?.code ?? ""; } catch { /* dan alleen het nummer */ }
  if (r.status === 429 || r.status >= 500) throw new Later(wachttijd(r.kop), WIE);
  if (r.status === 410 || /^(?:syncState|resync)/i.test(code)) throw new Verlopen();
  if (r.status === 401) throw fout("De aanmelding geldt niet meer. Meld je opnieuw aan.", 401);
  if (r.status === 403 || /^Mailbox/i.test(code)) throw new Niet("Microsoft laat dit niet toe. Bij een account van je werk moet de beheerder van je werk misschien eerst akkoord geven.");
  if (r.status === 404) throw new DaarWeg();
  throw fout(`Microsoft gaf een fout (${r.status}).`, 400);
}
interface Blad<T> { value?: T[]; "@odata.nextLink"?: string; "@odata.deltaLink"?: string; "@odata.count"?: number }
/** Alle bladen achter elkaar; geeft het laatste. */
async function bladen<T>(k: Koppeling, pad: string, o: Record<string, string>, doe: (l: T[]) => void): Promise<Blad<T>> {
  let blad = await vraag<Blad<T>>(k, pad, o), n = 0; doe(blad.value ?? []);
  while (blad["@odata.nextLink"] && ++n < 500) { blad = await vraag<Blad<T>>(k, blad["@odata.nextLink"]); doe(blad.value ?? []); }
  return blad;
}
/** Microsoft staat per account vier vragen tegelijk toe; drie laat ruimte voor de rest. */
async function samen<T, U>(l: T[], doe: (x: T) => Promise<U>): Promise<U[]> {
  const uit: U[] = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(3, l.length) }, async () => { while (i < l.length) { const n = i++; uit[n] = await doe(l[n]); } }));
  return uit;
}
async function* stapels<T>(ids: string[], maak: (id: string) => T, per: number): AsyncGenerator<T[]> { for (let i = 0; i < ids.length; i += per) yield ids.slice(i, i + per).map(maak); }
/** Wanneer er voor het laatst iets veranderde, en hoeveel er staat: dan valt ook op dat er iets weg is. */
async function laatst(k: Koppeling, pad: string): Promise<string> {
  const b = await vraag<Blad<{ id: string; lastModifiedDateTime?: string }>>(k, pad, { $select: "id,lastModifiedDateTime", $orderby: ["lastModifiedDateTime", "desc"].join(" "), $top: "1", $count: "true" });
  return [b["@odata.count"] ?? "", b.value?.[0]?.id ?? "", b.value?.[0]?.lastModifiedDateTime ?? ""].join(" ");
}
/** Kan een account zo'n vraag niet aan, dan weten we het niet en lezen we alles. */
const ofLeeg = (e: unknown) => { if ((e as { statusCode?: number }).statusCode === 400) return null; throw e; };

// ───────── Agenda's ─────────

interface Moment { dateTime?: string; timeZone?: string }
interface Herhaling {
  pattern?: { type?: string; interval?: number; month?: number; dayOfMonth?: number; daysOfWeek?: string[]; firstDayOfWeek?: string; index?: string };
  range?: { type?: string; endDate?: string; numberOfOccurrences?: number; recurrenceTimeZone?: string };
}
export interface Afspraak {
  id: string; iCalUId?: string; type?: string; subject?: string; body?: { contentType?: string; content?: string }; location?: { displayName?: string }; start?: Moment; end?: Moment; isAllDay?: boolean; isCancelled?: boolean;
  recurrence?: Herhaling | null; responseStatus?: { response?: string }; isReminderOn?: boolean; reminderMinutesBeforeStart?: number; originalStartTimeZone?: string; originalStart?: string; cancelledOccurrences?: string[]; exceptionOccurrences?: Afspraak[];
}
const zone = (naam?: string) => (/^tzone:\/\/Microsoft\/Utc$/i.test(naam ?? "") ? "UTC" : bekendeZone(naam));
/** "2026-01-06T18:00:00.0000000" in de tijdzone die erbij staat. Van een hele dag telt alleen de datum. */
function moment(m: Moment | undefined, heel: boolean): number {
  const klok = Date.parse(heel ? `${(m?.dateTime ?? "").slice(0, 10)}T00:00:00Z` : `${(m?.dateTime ?? "").slice(0, 19)}Z`), tz = zone(m?.timeZone);
  return heel || !Number.isFinite(klok) || tz === "UTC" ? klok : wallToUtc(klok, tz ?? STANDAARD);
}
/** De datum van een tijdstip dat op middernacht bedoeld is: in UTC, of in de tijdzone van de afspraak. */
const dagVan = (t: number, tz: string) => (t % DAG === 0 ? t : Math.floor(utcToWall(t, tz) / DAG) * DAG);

const WEEKDAG: Record<string, string> = { sunday: "SU", monday: "MO", tuesday: "TU", wednesday: "WE", thursday: "TH", friday: "FR", saturday: "SA" };
const HOEVEELSTE: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, last: -1 };
/** De 31e is bij Outlook in een kortere maand de laatste dag; in een agendabestand zou die maand worden overgeslagen. */
const maanddag = (n = 1) => (n > 28 ? `BYMONTHDAY=${Array.from({ length: n - 27 }, (_, i) => 28 + i).join(",")};BYSETPOS=-1` : `BYMONTHDAY=${n}`);
export function regel(h: Herhaling | null | undefined, heel: boolean, tz: string): string | null {
  const p = h?.pattern, r = h?.range; if (!p?.type) return null;
  const dagen = `BYDAY=${(p.daysOfWeek ?? []).map((d) => WEEKDAG[d.toLowerCase()]).filter(Boolean).join(",")}`, welke = `${dagen};BYSETPOS=${HOEVEELSTE[p.index?.toLowerCase() ?? "first"] ?? 1}`, maand = `BYMONTH=${p.month || 1}`;
  const wat = ({ daily: ["DAILY"], weekly: ["WEEKLY", dagen, `WKST=${WEEKDAG[p.firstDayOfWeek?.toLowerCase() ?? ""] ?? "SU"}`], absolutemonthly: ["MONTHLY", maanddag(p.dayOfMonth)], relativemonthly: ["MONTHLY", welke], absoluteyearly: ["YEARLY", maand, maanddag(p.dayOfMonth)], relativeyearly: ["YEARLY", maand, welke] } as Record<string, string[]>)[p.type.toLowerCase()];
  if (!wat || (wat.includes(dagen) || wat.includes(welke)) && dagen === "BYDAY=") return null;
  const soort = r?.type?.toLowerCase(), dag = r?.endDate ?? "", stempel = (t: number) => new Date(t).toISOString().replace(/[-:]|\.\d{3}/g, "");
  const eind = soort === "numbered" && r?.numberOfOccurrences ? [`COUNT=${r.numberOfOccurrences}`] : soort === "enddate" && /^\d{4}-\d\d-\d\d$/.test(dag) ? [`UNTIL=${heel ? dag.replace(/-/g, "") : stempel(wallToUtc(Date.parse(`${dag}T23:59:59Z`), tz))}`] : [];
  return [`FREQ=${wat[0]}`, ...(p.interval && p.interval > 1 ? [`INTERVAL=${p.interval}`] : []), ...wat.slice(1), ...eind].join(";");
}
const nee = (e: Afspraak) => !!e.isCancelled || e.responseStatus?.response === "declined";
function rij(e: Afspraak, uid: string, tz: string): EventRow | null {
  const heel = !!e.isAllDay, start = moment(e.start, heel), eind = moment(e.end, heel); if (!Number.isFinite(start)) return null;
  const tekst = e.body?.content ?? "", om = (/^html$/i.test(e.body?.contentType ?? "") ? platteTekst(tekst) : tekst).replace(/\r\n/g, "\n").trim();
  return { id: 0, uid, calendar_id: 0, title: e.subject?.trim() || "(zonder titel)", description: om || null, location: e.location?.displayName || null, start, end: Number.isFinite(eind) ? eind : start + (heel ? DAG : 36e5), all_day: heel ? 1 : 0, tz: heel ? null : tz,
    rrule: null, exdates: "[]", reminder_min: e.isReminderOn && Number.isInteger(e.reminderMinutesBeforeStart) ? e.reminderMinutesBeforeStart! : null, updated: 0 };
}
/** Eén afspraak of een hele reeks, met de keren die anders zijn. Wat iemand afsloeg laten we weg. */
export function reeks(e: Afspraak, uid: string): EventRow[] {
  const heel = !!e.isAllDay, tz = zone(e.recurrence?.range?.recurrenceTimeZone) ?? zone(e.originalStartTimeZone) ?? STANDAARD, eerste = nee(e) ? null : rij(e, uid, tz); if (!eerste) return [];
  eerste.rrule = regel(e.recurrence, heel, tz); if (!eerste.rrule) return [eerste];
  const klok = heel ? 0 : ((utcToWall(eerste.start, tz) % DAG) + DAG) % DAG, keer = (dag: string) => { const t = Date.parse(`${dag}T00:00:00Z`); return heel ? t : wallToUtc(t + klok, tz); };
  // Een vervallen keer heet "OID.<nummer van de reeks>.2026-01-20".
  const over = (e.cancelledOccurrences ?? []).flatMap((o) => { const d = /\.(\d{4}-\d\d-\d\d)$/.exec(o)?.[1]; return d ? [keer(d)] : []; }), los: EventRow[] = [];
  for (const x of e.exceptionOccurrences ?? []) {
    const toen = Date.parse(x.originalStart ?? ""); if (!Number.isFinite(toen)) continue; const wanneer = heel ? dagVan(toen, tz) : toen;
    const r = nee(x) ? null : rij(x, `${uid}#${wanneer}`, zone(x.originalStartTimeZone) ?? tz); if (r) los.push(r); else over.push(wanneer);
  }
  eerste.exdates = JSON.stringify([...new Set(over)].sort((a, b) => a - b));
  return [eerste, ...los.sort((a, b) => a.start - b.start)];
}

const WAT = "id,iCalUId,type,subject,body,location,start,end,isAllDay,isCancelled,recurrence,responseStatus,isReminderOn,reminderMinutesBeforeStart,originalStartTimeZone,originalStart", VOORUIT = 90;
/**
 * Is er iets anders dan de vorige keer? Een nieuwe, gewijzigde of verwijderde afspraak of reeks zien we aan `laatst`. Eén keer uit een reeks zien
 * we daar niet zeker aan: daarvoor kijken we ook naar elke keer van de komende drie maanden, geteld vanaf dezelfde dag. De rest komt goed als
 * index.ts eens per dag alles vergelijkt.
 */
async function merkAgenda(k: Koppeling, pad: string, dag: string): Promise<string> {
  const keren: string[] = [], van = Date.parse(dag), l = await laatst(k, `${pad}/events`);
  await bladen<{ id: string; changeKey?: string }>(k, `${pad}/calendarView`, { startDateTime: new Date(van).toISOString(), endDateTime: new Date(van + VOORUIT * DAG).toISOString(), $select: "id,changeKey", $top: "500" }, (b) => { for (const x of b) keren.push(`${x.id} ${x.changeKey ?? ""}`); });
  return `${dag}|${versieVan([l, keren.sort()])}`;
}
async function agenda(k: Koppeling, id: string, merk: string | null): Promise<Stand | null> {
  const pad = `/me/calendars/${encodeURIComponent(id)}`, kijk = (dag: string) => merkAgenda(k, pad, dag).catch(ofLeeg);
  if (merk && await kijk(merk.split("|")[0]) === merk) return null;
  // Eerst het merk, dan de inhoud: wat er tijdens het lezen verandert, zien we dan de volgende keer.
  const nieuw = await kijk(new Date().toISOString().slice(0, 10)), items: Afspraak[] = [];
  await bladen<Afspraak>(k, `${pad}/events`, { $select: WAT, $top: "250" }, (l) => { items.push(...l); });
  await samen(items.filter((e) => e.type === "seriesMaster" && !nee(e)), async (e) => {
    try { Object.assign(e, await vraag<Afspraak>(k, `${pad}/events/${encodeURIComponent(e.id)}`, { $select: "id,cancelledOccurrences,exceptionOccurrences", $expand: "exceptionOccurrences" })); } catch (f) { if (!(f instanceof DaarWeg)) throw f; }
  });
  const alles = new Map<string, EventRow[]>();
  for (const e of items) { const u = (e.iCalUId ?? e.id).replace(/#/g, "_"), uid = alles.has(u) ? `${u}-${versieVan(e.id)}` : u, r = reeks(e, uid); if (r.length) alles.set(uid, r); }
  const versies = new Map([...alles].map(([uid, r]) => [uid, versieVan(r)]));
  return { merk: nieuw, alles: versies, haal: (ids) => stapels(ids, (uid) => ({ id: uid, versie: versies.get(uid)!, ics: exportIcs(alles.get(uid)!) }), 50) };
}

// ───────── Taken ─────────

interface Taak { id: string; "@removed"?: object; title?: string; body?: { content?: string; contentType?: string }; status?: string; dueDateTime?: Moment | null; completedDateTime?: Moment | null; checklistItems?: { displayName?: string; isChecked?: boolean }[] }
function taakVan(t: Taak): Stuk["taak"] {
  const tekst = t.body?.content ?? "", om = (/^html$/i.test(t.body?.contentType ?? "") ? platteTekst(tekst) : tekst).replace(/\r\n/g, "\n").trim(), stappen = (t.checklistItems ?? []).filter((s) => s.displayName).map((s) => `[${s.isChecked ? "x" : " "}] ${s.displayName}`).join("\n");
  const klaar = moment(t.completedDateTime ?? undefined, false), voor = moment(t.dueDateTime ?? undefined, false);
  return { titel: t.title!.replace(/\s+/g, " ").trim().slice(0, 500), notitie: [om, stappen].filter(Boolean).join("\n\n").slice(0, 20_000), datum: Number.isFinite(voor) ? new Date(dagVan(voor, STANDAARD)).toISOString().slice(0, 10) : null, klaar: t.status === "completed" ? klaar || 1 : null };
}
async function taken(k: Koppeling, id: string, merk: string | null): Promise<Stand | null> {
  if (merk) try { const b = await vraag<Blad<Taak>>(k, merk); if (!b.value?.length && !b["@odata.nextLink"]) return null; } catch (e) { if (!(e instanceof Verlopen)) throw e; }
  const alles = new Map<string, Omit<Stuk, "id" | "versie">>();
  const laatste = await bladen<Taak>(k, `/me/todo/lists/${encodeURIComponent(id)}/tasks/delta`, { $expand: "checklistItems" }, (l) => { for (const t of l) if (t["@removed"]) alles.delete(t.id); else if (t.title?.trim()) alles.set(t.id, { taak: taakVan(t) }); });
  const versies = new Map([...alles].map(([nr, s]) => [nr, versieVan(s)]));
  return { merk: laatste["@odata.deltaLink"] ?? null, alles: versies, haal: (ids) => stapels(ids, (nr) => ({ id: nr, versie: versies.get(nr)!, ...alles.get(nr)! }), 100) };
}

// ───────── Contacten ─────────

interface Adr { street?: string; city?: string; state?: string; countryOrRegion?: string; postalCode?: string }
interface Mens {
  id: string; displayName?: string; givenName?: string; surname?: string; emailAddresses?: { address?: string }[]; businessPhones?: string[]; homePhones?: string[]; mobilePhone?: string | null; homeAddress?: Adr; businessAddress?: Adr; otherAddress?: Adr;
  companyName?: string | null; birthday?: string | null; personalNotes?: string; categories?: string[];
}
const WAT_MENS = "id,displayName,givenName,surname,emailAddresses,businessPhones,homePhones,mobilePhone,homeAddress,businessAddress,otherAddress,companyName,birthday,personalNotes,categories";
function contactVan(m: Mens): { naam: string; details: Details } {
  const nummers = (l: (string | null | undefined)[] | undefined, soort: Label) => (l ?? []).filter((n): n is string => !!n?.trim()).map((n) => ({ waarde: n.trim(), soort }));
  const emails = (m.emailAddresses ?? []).filter((e) => /@/.test(e.address ?? "")).map((e) => ({ waarde: e.address!.trim(), soort: "" as Label })), phones = [...nummers([m.mobilePhone], "cell"), ...nummers(m.homePhones, "home"), ...nummers(m.businessPhones, "work")];
  const adres = (a: Adr | undefined, soort: Label): Adres[] => (a && Object.values(a).some(Boolean) ? [{ postbus: "", extra: "", straat: a.street ?? "", plaats: a.city ?? "", regio: a.state ?? "", postcode: a.postalCode ?? "", land: a.countryOrRegion ?? "", soort }] : []);
  // Zonder jaar staat er bij Outlook 1604.
  const d = /^(\d{4})-(\d\d-\d\d)/.exec(m.birthday ?? ""), bedrijf = m.companyName?.trim() ?? "";
  return { naam: m.displayName?.trim() || [m.givenName, m.surname].filter(Boolean).join(" ").trim() || bedrijf || emails[0]?.waarde || phones[0]?.waarde || "", details: {
    emails, phones, bedrijf, notitie: (m.personalNotes ?? "").replace(/\r\n/g, "\n").trim(), verjaardag: d ? `${Number(d[1]) > 1604 ? d[1] : "-"}-${d[2]}` : "", groepen: (m.categories ?? []).filter(Boolean),
    adressen: [...adres(m.homeAddress, "home"), ...adres(m.businessAddress, "work"), ...adres(m.otherAddress, "")] } };
}
async function foto(k: Koppeling, id: string): Promise<string | undefined> {
  let r; try { r = await k.haal(naarGraph(k, `/me/contacts/${encodeURIComponent(id)}/photo/$value`), { max: MB, tijd: 15_000, kop: { Accept: "image/*" } }); } catch { return; /* dan zonder foto */ }
  if (r.status === 429) throw new Later(wachttijd(r.kop), WIE);
  const b = r.ok ? r.data.toString("base64") : ""; return b.length <= MAX_FOTO && /^(?:\/9j\/|iVBORw0KGgo)/.test(b) ? b : undefined;
}
const GEWOON = "contacten";
async function contacten(k: Koppeling, map: string, merk: string | null): Promise<Stand | null> {
  const pad = map === GEWOON ? "/me/contacts" : `/me/contactFolders/${encodeURIComponent(map)}/contacts`, nieuw = await laatst(k, pad).catch(ofLeeg);
  if (merk && nieuw === merk) return null;
  const alles = new Map<string, { naam: string; details: Details }>();
  await bladen<Mens>(k, pad, { $select: WAT_MENS, $top: "250" }, (l) => { for (const m of l) { const c = contactVan(m); if (c.naam) alles.set(m.id, c); } });
  const versies = new Map([...alles].map(([id, c]) => [id, versieVan(c)]));
  return { merk: nieuw, alles: versies, async *haal(ids) { for (let i = 0; i < ids.length; i += 25) yield await samen(ids.slice(i, i + 25), async (id) => ({ id, versie: versies.get(id)!, contact: { ...alles.get(id)!, foto: await foto(k, id) } })); } };
}

// ───────── Alles bij elkaar ─────────

async function plekken(k: Koppeling): Promise<Plek[]> {
  const uit: Plek[] = [], mis: unknown[] = [];
  // Een account zonder To Do of zonder adresboek heeft nog wel een agenda.
  const deel = async (werk: () => Promise<unknown>) => { try { await werk(); } catch (e) { if (!(e instanceof Niet || e instanceof DaarWeg)) throw e; mis.push(e); } };
  await deel(async () => {
    const ik = (await vraag<{ owner?: { address?: string } }>(k, "/me/calendar", { $select: "id,owner" })).owner?.address?.toLowerCase();
    await bladen<{ id: string; name?: string; hexColor?: string; owner?: { address?: string }; isDefaultCalendar?: boolean; canEdit?: boolean }>(k, "/me/calendars", { $top: "100" }, (l) => { for (const a of l) {
      const eigen = !a.owner?.address || a.owner.address.toLowerCase() === ik; uit.push({ soort: "agenda", extern: a.id, naam: a.name ?? "Agenda", kleur: a.hexColor || undefined, vanAnder: !eigen, voorstel: !!a.isDefaultCalendar || (eigen && !!a.canEdit) });
    } });
  });
  await deel(async () => {
    await vraag(k, "/me/contacts", { $top: "1", $select: "id" }); uit.push({ soort: "contacten", extern: GEWOON, naam: "Contacten", voorstel: true });
    await bladen<{ id: string; displayName?: string }>(k, "/me/contactFolders", { $top: "100" }, (l) => { for (const m of l) uit.push({ soort: "contacten", extern: m.id, naam: m.displayName ?? "Contacten", voorstel: true }); });
  });
  await deel(() => bladen<{ id: string; displayName?: string; isOwner?: boolean; wellknownListName?: string }>(k, "/me/todo/lists", {}, (l) => { for (const t of l) uit.push({ soort: "taken", extern: t.id, naam: t.displayName ?? "Taken", vanAnder: t.isOwner === false, voorstel: t.wellknownListName !== "flaggedEmails", gewoon: t.wellknownListName === "defaultList" }); }));
  if (!uit.length && mis.length) throw fout("Bij dit account hoort geen agenda van Microsoft.");
  return uit;
}
/** Wat dit account niet mag, wordt een zin bij die ene agenda of lijst. */
const inZin = async <T>(werk: Promise<T>): Promise<T> => { try { return await werk; } catch (e) { throw e instanceof Niet ? fout(e.zin) : e; } };
export const outlook: Lezer = {
  naam: WIE, plekken: (k) => inZin(plekken(k)),
  lees: (k, p, merk) => inZin(p.soort === "agenda" ? agenda(k, p.extern, merk) : p.soort === "taken" ? taken(k, p.extern, merk) : contacten(k, p.extern, merk)),
};
registreerLezer("outlook", outlook);
