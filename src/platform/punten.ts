// taal: niet vertalen (het koppelvlak zelf is in het Engels; fouten komen uit de gewone routes en staan daar vertaald)
/**
 * Alles wat een ander programma met een sleutel kan. Uit deze tabel komen de routes (api.ts), de controle van de invoer en de beschrijving
 * (openapi.ts), dus die kunnen niet uit elkaar lopen.
 *
 * Een punt haalt zijn gegevens bij de gewone routes van de cloud (`binnen`), zodat delen, rechten en limieten overal hetzelfde werken. Iets
 * nieuws toevoegen: een regel in PUNTEN. Wat er eenmaal in staat blijft bestaan en betekent hetzelfde; anders wordt het /api/v2.
 */
import crypto from "node:crypto";
import type { FastifyRequest } from "fastify";
import { meld } from "../meldingen/index.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { getUser } from "../users.js";
import { plat } from "../plat.js";
import { een, maakSeintje, seintjesVan, toon, verwijder } from "./seintjes.js";
import { SOORTEN } from "./veranderd.js";
import { magDit, type Recht, type Sleutel } from "./sleutels.js";
import type { Veld, Velden } from "./velden.js";

export type Obj = Record<string, any>;
export interface Vraag {
  userId: number; sleutel: Sleutel; id: string; query: Obj; body: Obj; req: FastifyRequest;
  /** Een gewone route van de cloud, namens deze persoon. Gaat er iets mis, dan krijgt het programma dezelfde fout. */
  binnen: (methode: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, body?: unknown) => Promise<any>;
}
export interface Punt {
  methode: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; pad: string; groep: string; recht: Recht | null; titel: string; uitleg?: string;
  query?: Velden; body?: Velden; verplicht?: string[];
  /** Wat eruit komt. `lijst`: { items, total?, next? }. Niets: 204. */
  uit?: Velden; lijst?: boolean;
  doe?: (v: Vraag) => Promise<unknown>;
  /** Een bestand: het verzoek gaat door naar dit adres binnen de cloud, met hervatten en al. */
  bestand?: (id: string) => string;
  /** Uploaden (multipart). */
  upload?: { url: (q: Obj) => string; antwoord: (r: Obj[]) => Obj[] };
}

export const fout = (statusCode: number, tekst: string) => Object.assign(new Error(tekst), { statusCode });

// ───────── Velden ─────────

const tekst = (naam: string, uitleg: string, o: Partial<Veld> = {}): Veld => ({ in: naam, type: "text", uitleg, ...o });
const getal = (naam: string, uitleg: string, o: Partial<Veld> = {}): Veld => ({ in: naam, type: "integer", uitleg, ...o });
const ja = (naam: string, uitleg: string): Veld => ({ in: naam, type: "boolean", uitleg });
const tijd = (naam: string, uitleg: string, o: Partial<Veld> = {}): Veld => ({ in: naam, type: "time", uitleg, ...o });
const dag = (naam: string, uitleg: string, o: Partial<Veld> = {}): Veld => ({ in: naam, type: "date", uitleg, ...o });
const nr = (uitleg = "Identifier"): Veld => getal("id", uitleg, { min: 1 });
const zonder = (v: Velden, ...weg: string[]): Velden => Object.fromEntries(Object.entries(v).filter(([k]) => !weg.includes(k)));

const BLAD: Velden = { limit: getal("aantal", "How many items to return (default 100)", { min: 1, max: 200 }), offset: getal("vanaf", "How many items to skip", { min: 0 }) };
const VERDER: Velden = { limit: getal("limit", "How many items to return (default 50)", { min: 1, max: 200 }), cursor: tekst("cursor", "The `next` value of the previous page", { patroon: "^\\d{1,16}_\\d{1,16}$" }) };

const AGENDA: Velden = { id: nr(), name: tekst("name", "Name"), color: tekst("color", "Colour as #rrggbb"), can_write: ja("schrijven", "Whether you may change events in it") };
const AFSPRAAK: Velden = {
  id: nr(), calendar_id: getal("calendar_id", "Calendar the event is in", { min: 1 }), title: tekst("title", "Title", { max: 1000, min: 1 }),
  description: tekst("description", "Notes", { max: 64_000, leeg: true }), location: tekst("location", "Place, or a link to a video call", { max: 64_000, leeg: true }),
  starts_at: tijd("start", "Start. For an all-day event: midnight UTC of the first day"), ends_at: tijd("end", "End. For an all-day event: midnight UTC of the day after the last day"),
  all_day: ja("all_day", "All-day event"), time_zone: tekst("tz", "Time zone name such as Europe/Amsterdam; repeating events follow its clock", { max: 100, leeg: true }),
  recurrence: tekst("rrule", "Repeat rule (RFC 5545 RRULE, without the prefix)", { max: 1000, leeg: true }), reminder_minutes: getal("reminder_min", "Remind this many minutes before the start", { min: 0, max: 525_600, leeg: true }),
};
const KEER: Velden = { ...AFSPRAAK, occurrence_starts_at: tijd("occurrence_start", "Start of this occurrence"), occurrence_ends_at: tijd("occurrence_end", "End of this occurrence"), recurring: ja("recurring", "Part of a repeating event") };

const HERHAAL = { none: "", daily: "dag", weekdays: "werkdag", weekly: "week", monthly: "maand", yearly: "jaar" };
const TAAK: Velden = {
  id: nr(), title: tekst("titel", "Title", { max: 500, min: 1 }), notes: tekst("notitie", "Notes", { max: 20_000 }), list_id: getal("lijst", "Task list, or null for the default list", { min: 1, leeg: true }),
  due_on: dag("datum", "Due date", { leeg: true }), remind_at: tijd("herinnering", "When to remind", { leeg: true }), repeats: tekst("herhaal", "How often it comes back after completing", { keuze: HERHAAL }),
  completed_at: tijd("klaar", "When it was completed, or null", { leeg: true }), updated_at: tijd("gewijzigd", "Last change"),
};
const NOTITIE: Velden = {
  id: nr(), title: tekst("titel", "Title", { max: 500 }), text: tekst("tekst", "Full text", { max: 200_000 }), pinned: ja("vast", "Pinned to the top"),
  can_write: ja("schrijven", "Whether you may change it"), revision: getal("gewijzigd", "Send this back when changing the note, so nobody's work is overwritten", { min: 0 }),
};
const SOORT = { other: "", home: "home", work: "work", mobile: "cell" };
const bijContact = (wat: string): Velden => ({ value: tekst("waarde", wat, { max: 320 }), type: tekst("soort", "Kind", { keuze: SOORT }) });
const CONTACT: Velden = {
  id: tekst("id", "Identifier"), name: tekst("name", "Full name", { max: 1000, min: 1 }),
  emails: { in: "emails", type: "list", uitleg: "Email addresses", max: 20, velden: bijContact("Email address") }, phones: { in: "phones", type: "list", uitleg: "Phone numbers", max: 20, velden: bijContact("Phone number") },
  company: tekst("bedrijf", "Company", { max: 500 }), birthday: tekst("verjaardag", "Birthday as YYYY-MM-DD, or --MM-DD without a year", { max: 10 }), notes: tekst("notitie", "Notes", { max: 20_000 }),
  groups: { in: "groepen", type: "list", uitleg: "Groups such as Family", max: 20 }, revision: getal("revision", "Send this back when changing the contact", { min: 1 }),
};
const BESTAND: Velden = {
  id: nr(), name: tekst("naam", "File or folder name", { max: 240, min: 1 }), folder_id: getal("map", "Folder it is in, or null for the top level", { min: 1, leeg: true }), is_folder: ja("isMap", "Folder instead of a file"),
  size: getal("grootte", "Size in bytes"), mime_type: tekst("soort", "Type, when the cloud can show it", { leeg: true }), updated_at: tijd("gewijzigd", "Last change", { leeg: true }),
};
const FOTO: Velden = {
  id: nr(), filename: tekst("filename", "Original file name"), mime_type: tekst("mime", "Type"), width: getal("width", "Width in pixels", { leeg: true }), height: getal("height", "Height in pixels", { leeg: true }),
  taken_at: tijd("taken_at", "When it was taken", { leeg: true }), description: tekst("description", "Caption"), is_video: ja("is_video", "Video instead of a photo"), is_favorite: ja("is_favorite", "Marked as favourite"),
};
const MAILREGEL: Velden = {
  id: nr(), folder: tekst("folder", "Folder: inbox, sent, archive, drafts, spam or trash"), from_address: tekst("from_addr", "Sender address"), from_name: tekst("from_name", "Sender name"),
  to: { in: "aan", type: "list", uitleg: "Recipients" }, subject: tekst("subject", "Subject"), snippet: tekst("snippet", "First lines"), received_at: tijd("date", "Date"),
  is_read: ja("is_read", "Read"), is_starred: ja("is_starred", "Starred"), labels: { in: "labels", type: "list", uitleg: "Labels" },
};
const MAIL: Velden = {
  ...MAILREGEL, cc: { in: "cc", type: "list", uitleg: "Copy recipients" }, text: tekst("body_text", "Body as plain text"), html: tekst("body_html", "Body as HTML, exactly as received: never show it without sanitising", { leeg: true }),
  attachments: { in: "attachments", type: "list", uitleg: "Attachments", velden: { id: nr(), filename: tekst("filename", "File name"), mime_type: tekst("mime", "Type"), size: getal("size", "Size in bytes") } },
};
const MAPPEN = Object.fromEntries(["inbox", "sent", "archive", "drafts", "spam", "trash"].map((x) => [x, x]));
const CONCEPT: Velden = {
  to: { in: "to", type: "list", uitleg: "Recipients", max: 100 }, cc: { in: "cc", type: "list", uitleg: "Copy recipients", max: 100 }, subject: tekst("subject", "Subject", { max: 10_000 }), text: tekst("text", "Body as plain text", { max: 2_000_000 }),
};

const centen = (naam: string, uitleg: string, o: Partial<Veld> = {}): Veld => getal(naam, `${uitleg}, in cents`, o), UUID = "^[0-9a-f-]{36}$";
const KLANT: Velden = {
  id: tekst("id", "Identifier"), name: tekst("naam", "Name", { max: 200, min: 1 }), kind: tekst("soort", "Kind", { keuze: { company: "bedrijf", person: "persoon" } }), status: tekst("status", "Status", { keuze: { new: "nieuw", active: "actief", archived: "archief" } }),
  addresses: { in: "adressen", type: "list", uitleg: "Email addresses, or @domain for a whole company", max: 20 }, phone: tekst("telefoon", "Phone number", { max: 50 }), city: tekst("plaats", "Town", { max: 100 }),
  registration_number: tekst("kvk", "Chamber of Commerce number", { max: 40 }), vat_number: tekst("btw", "VAT number", { max: 40 }), reference: tekst("nummer", "Your own number for this client", { max: 40 }),
  hourly_rate: centen("tarief", "Rate per hour, or null for the usual rate", { min: 0, max: 10_000_000, leeg: true }), notes: tekst("notitie", "Notes", { max: 20_000 }),
};
const PROJECT: Velden = { id: tekst("id", "Identifier"), client_id: tekst("klant", "Client"), name: tekst("naam", "Name") };
const UREN: Velden = {
  id: tekst("id", "Identifier"), client_id: tekst("klant", "Client, or null for your own hours", { patroon: UUID, leeg: true }), project_id: tekst("project", "Project of this client", { patroon: UUID, leeg: true }), date: dag("dag", "Day"),
  minutes: getal("minuten", "Minutes", { min: 1, max: 1440 }), description: tekst("tekst", "What you did", { max: 2000 }), billable: ja("declarabel", "Can go on an invoice"), kind: tekst("soort", "Kind", { keuze: { work: "werk", travel: "reis", admin: "admin", sales: "werving" } }),
  hourly_rate: centen("tarief", "Rate at that time", { leeg: true }), invoiced: ja("gefactureerd", "Already on an invoice, so it can no longer change"),
};
const FACTUUR: Velden = {
  id: tekst("id", "Identifier"), client_id: tekst("klant", "Client"), kind: tekst("soort", "Kind", { keuze: { invoice: "factuur", credit: "credit" } }), number: tekst("nummer", "Invoice number, or null for a draft", { leeg: true }), date: dag("datum", "Invoice date", { leeg: true }), due_on: dag("vervalt", "Pay before", { leeg: true }),
  net: centen("excl", "Without VAT"), vat: centen("btw", "VAT"), total: centen("incl", "Total"), outstanding: centen("open", "Still to be paid"), finalised_at: tijd("definitief", "When it became final, or null for a draft", { leeg: true }),
};
const AFWEZIG: Velden = { person_id: getal("wieId", "Who"), person: tekst("wieNaam", "Name"), from: dag("van", "First day"), to: dag("tot", "Last day, included"), half_day: ja("half", "Only half of that day") };
const MEDEDELING: Velden = {
  id: nr(), title: tekst("titel", "Title"), text: tekst("tekst", "Text"), author: tekst("van", "Who wrote it"), group: tekst("groep", "Only for this group, or null for everyone", { leeg: true }),
  created_at: tijd("gemaakt", "When it was posted"), must_confirm: ja("bevestig", "Everyone is asked to confirm"), read: ja("gelezen", "Read by the person of this key"),
};
const TICKETSOORT = { incident: "storing", request: "vraag", problem: "probleem", change: "wijziging" }, TICKETSTAND = { new: "nieuw", in_progress: "bezig", waiting_for_reporter: "wacht", waiting_for_others: "extern", solved: "opgelost", closed: "dicht" };
const TICKET: Velden = {
  id: nr("Ticket number"), title: tekst("titel", "What it is about", { max: 200, min: 1 }), kind: tekst("soort", "Kind", { keuze: TICKETSOORT }), status: tekst("stand", "Where it stands", { keuze: TICKETSTAND }), priority: getal("voorrang", "1 is the highest, 4 the lowest", { min: 1, max: 4 }),
  desk: tekst("loketNaam", "Desk that handles it"), reporter: tekst("melderNaam", "Who reported it; null for the cloud itself or someone who left", { leeg: true }), assignee: tekst("wieNaam", "Who is solving it", { leeg: true }), created_at: tijd("gemaakt", "When it was reported"), updated_at: tijd("gewijzigd", "Last change"), due_at: tijd("klaarVoor", "When it should be solved; null when there is no deadline or the clock stands still", { leeg: true }),
};
const TICKETHEEL: Velden = { ...TICKET, text: tekst("tekst", "What was reported"), solution: tekst("oplossing", "How it was solved") };
const ticket = (t: Obj): Obj => { if (t.weg) throw fout(404, "Dit ticket is er niet, of je mag het niet zien"); return { ...t, loketNaam: t.loket.naam ?? t.loket, melderNaam: t.melder?.naam || null, wieNaam: t.wie?.naam || null }; };
const INKOOP: Velden = {
  id: tekst("id", "Identifier"), status: tekst("status", "`new` waits for the person, `approved` counts", { keuze: { new: "nieuw", approved: "goed", skipped: "over", rejected: "geen" } }), supplier: tekst("leverancier", "Supplier"), number: tekst("nummer", "Invoice number"), date: dag("datum", "Invoice date", { leeg: true }), due_on: dag("vervalt", "Pay before", { leeg: true }),
  total: centen("incl", "Total", { leeg: true }), vat: centen("btw", "VAT", { leeg: true }), currency: tekst("valuta", "Currency"), category: tekst("categorie", "Category"), paid_on: dag("betaald", "Paid on", { leeg: true }),
};

const WEBHOOK: Velden = { id: tekst("id", "Identifier"), url: tekst("adres", "Where it goes"), events: { in: "soorten", type: "list", uitleg: "Which events" }, active: ja("aan", "False after days without a good answer"), last_error: tekst("fout", "Last problem", { leeg: true }) };

// ───────── Wat er kan ─────────

const vraag = (o: Obj) => { const q = new URLSearchParams(Object.entries(o).filter(([, w]) => w !== undefined).map(([k, w]) => [k, String(w)])).toString(); return q && `?${q}`; };
const lijst = (r: any) => JSON.parse(r || "[]") as unknown;
/** Lange lijsten: `next` wijst naar waar de vorige bladzijde ophield. */
async function verder(v: Vraag, url: string, extra: Obj, veld: string, naar: (r: Obj) => Obj = (r) => r) {
  const { cursor, limit = 50, ...rest } = v.query, [before, beforeId] = cursor?.split("_") ?? [];
  const rijen = await v.binnen("GET", url + vraag({ ...rest, ...extra, limit, before, beforeId })) as Obj[], laatste = rijen.at(-1);
  return { items: rijen.map(naar), next: rijen.length >= limit && laatste?.[veld] ? `${laatste[veld]}_${laatste.id}` : null };
}
const mailRegel = (m: Obj) => ({ ...m, aan: adressen(m.to_addrs), labels: typeof m.labels === "string" ? lijst(m.labels) : m.labels ?? [] });
const adressen = (s: any): string[] => { const l = typeof s === "string" ? lijst(s) : s ?? []; return (l as (string | Obj)[]).map((a) => (typeof a === "string" ? a : a.address ?? "")).filter(Boolean); };
const contact = (c: Obj): Obj => ({ ...c, ...c.details });
const contactIn = ({ id: _i, name, revision, ...details }: Obj) => ({ name, ...(revision === undefined ? {} : { revision }), details });
async function eenContact(v: Vraag, id: string) {
  const c = (await v.binnen("GET", "/api/contacts") as Obj[]).find((x) => x.id === id);
  if (!c) throw fout(404, "Niet gevonden");
  return contact(c);
}

export const PUNTEN: Punt[] = [
  { methode: "GET", pad: "/me", groep: "Account", recht: null, titel: "Who this key belongs to", uit: { name: tekst("naam", "Name of the person"), address: tekst("adres", "Email address in this cloud"), key_name: tekst("sleutel", "Name of this key"), rights: { in: "rechten", type: "list", uitleg: "What this key may do" } },
    async doe(v) { const u = getUser(v.userId)!; return { naam: u.name, adres: u.address, sleutel: v.sleutel.naam, rechten: v.sleutel.rechten }; } },

  { methode: "GET", pad: "/calendars", groep: "Calendar", recht: "calendar:read", titel: "List calendars", uit: AGENDA, lijst: true,
    async doe(v) { return { items: (await v.binnen("GET", "/api/calendars") as Obj[]).map((c) => ({ ...c, schrijven: c.role !== "read" })) }; } },
  { methode: "GET", pad: "/events", groep: "Calendar", recht: "calendar:read", titel: "List events in a period", uitleg: "Repeating events are expanded: every occurrence is one item. The period can be about a year at most.",
    query: { from: tijd("from", "Start of the period"), to: tijd("to", "End of the period"), q: tekst("q", "Search words", { max: 1000 }) }, verplicht: ["from", "to"], uit: KEER, lijst: true,
    async doe(v) { return { items: await v.binnen("GET", `/api/events${vraag(v.query)}`) }; } },
  { methode: "GET", pad: "/events/{id}", groep: "Calendar", recht: "calendar:read", titel: "Get an event", uit: AFSPRAAK, doe: (v) => v.binnen("GET", `/api/events/${v.id}`) },
  { methode: "POST", pad: "/events", groep: "Calendar", recht: "calendar:write", titel: "Create an event", body: zonder(AFSPRAAK, "id"), verplicht: ["title", "starts_at", "ends_at"], uit: AFSPRAAK,
    async doe(v) { return v.binnen("GET", `/api/events/${(await v.binnen("POST", "/api/events", v.body)).id}`); } },
  { methode: "PATCH", pad: "/events/{id}", groep: "Calendar", recht: "calendar:write", titel: "Change an event", uitleg: "Only the fields you send change. For a repeating event this changes the whole series.", body: zonder(AFSPRAAK, "id"), uit: AFSPRAAK,
    async doe(v) { await v.binnen("PATCH", `/api/events/${v.id}`, v.body); return v.binnen("GET", `/api/events/${v.id}`); } },
  { methode: "DELETE", pad: "/events/{id}", groep: "Calendar", recht: "calendar:write", titel: "Delete an event", uitleg: "People who were already invited get a cancellation.", query: { occurrence: tijd("occurrence", "Delete only the occurrence with this start") },
    doe: (v) => v.binnen("DELETE", `/api/events/${v.id}${vraag(v.query)}`) },

  { methode: "GET", pad: "/task-lists", groep: "Tasks", recht: "tasks:read", titel: "List task lists", uit: { id: { ...nr("Identifier, or null for the default list"), leeg: true }, name: tekst("naam", "Name"), open: getal("open", "Number of open tasks") }, lijst: true,
    async doe(v) { return { items: await v.binnen("GET", "/api/taken/lijsten") }; } },
  { methode: "GET", pad: "/tasks", groep: "Tasks", recht: "tasks:read", titel: "List tasks", uit: TAAK, lijst: true,
    query: { list_id: tekst("lijst", "Only this list; `none` for the default list", { patroon: "^(none|[1-9]\\d{0,14})$" }), due_from: dag("van", "Due on or after"), due_to: dag("tot", "Due on or before"), q: tekst("q", "Search words", { max: 200 }), completed: ja("klaar", "Completed tasks instead of open ones"), ...BLAD },
    async doe(v) { const r = await v.binnen("GET", `/api/taken${vraag({ ...v.query, lijst: v.query.lijst === "none" ? "geen" : v.query.lijst, klaar: v.query.klaar ? "1" : undefined })}`); return { items: r.items, total: r.totaal }; } },
  { methode: "GET", pad: "/tasks/{id}", groep: "Tasks", recht: "tasks:read", titel: "Get a task", uit: TAAK, doe: (v) => v.binnen("GET", `/api/taken/${v.id}`) },
  { methode: "POST", pad: "/tasks", groep: "Tasks", recht: "tasks:write", titel: "Create a task", body: zonder(TAAK, "id", "completed_at", "updated_at"), verplicht: ["title"], uit: TAAK, doe: (v) => v.binnen("POST", "/api/taken", v.body) },
  { methode: "PATCH", pad: "/tasks/{id}", groep: "Tasks", recht: "tasks:write", titel: "Change a task", body: zonder(TAAK, "id", "completed_at", "updated_at"), uit: TAAK, doe: (v) => v.binnen("PATCH", `/api/taken/${v.id}`, v.body) },
  { methode: "POST", pad: "/tasks/{id}/complete", groep: "Tasks", recht: "tasks:write", titel: "Complete a task", uitleg: "A repeating task moves on to its next date.", uit: TAAK, doe: (v) => v.binnen("POST", `/api/taken/${v.id}/klaar`, { klaar: true }) },
  { methode: "POST", pad: "/tasks/{id}/reopen", groep: "Tasks", recht: "tasks:write", titel: "Reopen a task", uit: TAAK, doe: (v) => v.binnen("POST", `/api/taken/${v.id}/klaar`, { klaar: false }) },
  { methode: "DELETE", pad: "/tasks/{id}", groep: "Tasks", recht: "tasks:write", titel: "Delete a task", doe: (v) => v.binnen("DELETE", `/api/taken/${v.id}`) },

  { methode: "GET", pad: "/notes", groep: "Notes", recht: "notes:read", titel: "List notes", uit: { ...zonder(NOTITIE, "text", "can_write"), preview: tekst("begin", "First words") }, lijst: true, query: { q: tekst("q", "Search words", { max: 200 }), ...BLAD },
    async doe(v) { const r = await v.binnen("GET", `/api/notities${vraag(v.query)}`); return { items: r.items, total: r.totaal }; } },
  { methode: "GET", pad: "/notes/{id}", groep: "Notes", recht: "notes:read", titel: "Get a note", uit: NOTITIE, doe: (v) => v.binnen("GET", `/api/notities/${v.id}`) },
  { methode: "POST", pad: "/notes", groep: "Notes", recht: "notes:write", titel: "Create a note", body: { title: NOTITIE.title, text: NOTITIE.text }, uit: NOTITIE,
    async doe(v) { return v.binnen("GET", `/api/notities/${(await v.binnen("POST", "/api/notities", v.body)).id}`); } },
  { methode: "PATCH", pad: "/notes/{id}", groep: "Notes", recht: "notes:write", titel: "Change a note", uitleg: "Send the `revision` you read. If someone changed the note since, you get 409 and nothing is overwritten.", body: { title: NOTITIE.title, text: NOTITIE.text, revision: { ...NOTITIE.revision, in: "basis" } }, verplicht: ["revision"], uit: NOTITIE,
    async doe(v) { await v.binnen("PATCH", `/api/notities/${v.id}`, v.body); return v.binnen("GET", `/api/notities/${v.id}`); } },
  { methode: "DELETE", pad: "/notes/{id}", groep: "Notes", recht: "notes:write", titel: "Move a note to the trash",
    async doe(v) { if ((await v.binnen("GET", `/api/notities/${v.id}`)).weg) throw fout(404, "Niet gevonden"); return v.binnen("DELETE", `/api/notities/${v.id}`); } },

  { methode: "GET", pad: "/contacts", groep: "Contacts", recht: "contacts:read", titel: "List contacts", uit: CONTACT, lijst: true, query: { q: tekst("q", "Part of a name, address, number or company", { max: 200 }) },
    async doe(v) {
      const q = plat(v.query.q).trim(), alle = (await v.binnen("GET", "/api/contacts") as Obj[]).map(contact);
      const items = q ? alle.filter((c) => [c.name, c.bedrijf, ...c.emails.map((e: Obj) => e.waarde), ...c.phones.map((e: Obj) => e.waarde)].some((s) => plat(s).includes(q))) : alle;
      return { items, total: items.length };
    } },
  { methode: "GET", pad: "/contacts/{id}", groep: "Contacts", recht: "contacts:read", titel: "Get a contact", uit: CONTACT, doe: (v) => eenContact(v, v.id) },
  { methode: "POST", pad: "/contacts", groep: "Contacts", recht: "contacts:write", titel: "Create a contact", body: zonder(CONTACT, "id", "revision"), verplicht: ["name"], uit: CONTACT,
    async doe(v) { return eenContact(v, (await v.binnen("POST", "/api/contacts", contactIn(v.body))).id); } },
  { methode: "PATCH", pad: "/contacts/{id}", groep: "Contacts", recht: "contacts:write", titel: "Change a contact", uitleg: "Send the `revision` you read; 409 means it was changed since.", body: zonder(CONTACT, "id"), verplicht: ["revision"], uit: CONTACT,
    async doe(v) { const naam = v.body.name ?? (await eenContact(v, v.id)).name; await v.binnen("PUT", `/api/contacts/${v.id}`, contactIn({ ...v.body, name: naam })); return eenContact(v, v.id); } },
  { methode: "DELETE", pad: "/contacts/{id}", groep: "Contacts", recht: "contacts:write", titel: "Delete a contact", doe: (v) => v.binnen("DELETE", `/api/contacts/${v.id}`) },

  { methode: "GET", pad: "/files", groep: "Files", recht: "files:read", titel: "List a folder, or search everywhere", uit: BESTAND, lijst: true, query: { folder_id: getal("map", "Folder to list (default: top level)", { min: 1 }), q: tekst("q", "Search in names and contents", { max: 200 }), ...BLAD },
    async doe(v) { const r = await v.binnen("GET", `/api/bestanden${vraag(v.query)}`); return { items: r.items, total: r.totaal }; } },
  { methode: "GET", pad: "/files/{id}", groep: "Files", recht: "files:read", titel: "Get a file or folder", uit: BESTAND, doe: (v) => v.binnen("GET", `/api/bestanden/${v.id}`) },
  { methode: "GET", pad: "/files/{id}/content", groep: "Files", recht: "files:read", titel: "Download a file", bestand: (id) => `/api/bestanden/${id}/inhoud/bestand?download=1` },
  { methode: "POST", pad: "/files", groep: "Files", recht: "files:write", titel: "Upload files", uitleg: "Send multipart/form-data with one or more files. A file that is already there with the same contents is not stored twice.", query: { folder_id: getal("map", "Folder to put them in", { min: 1 }) },
    uit: { name: tekst("naam", "File name"), id: { ...nr(), leeg: true }, error: tekst("fout", "Why it failed", { leeg: true }) }, lijst: true, upload: { url: (q) => `/api/bestanden/upload${vraag(q)}`, antwoord: (r) => r } },
  { methode: "POST", pad: "/folders", groep: "Files", recht: "files:write", titel: "Create a folder", body: { name: BESTAND.name, folder_id: BESTAND.folder_id }, verplicht: ["name"], uit: BESTAND, doe: (v) => v.binnen("POST", "/api/bestanden/map", v.body) },
  { methode: "PATCH", pad: "/files/{id}", groep: "Files", recht: "files:write", titel: "Rename or move", body: { name: BESTAND.name, folder_id: BESTAND.folder_id }, uit: BESTAND, doe: (v) => v.binnen("PATCH", `/api/bestanden/${v.id}`, v.body) },
  { methode: "DELETE", pad: "/files/{id}", groep: "Files", recht: "files:write", titel: "Move to the trash",
    // Een tweede keer verwijderen zou het voorgoed wissen; dat doet alleen de persoon zelf.
    async doe(v) { await v.binnen("GET", `/api/bestanden/${v.id}`); return v.binnen("DELETE", `/api/bestanden/${v.id}`); } },

  { methode: "GET", pad: "/photos", groep: "Photos", recht: "photos:read", titel: "List photos and videos, newest first", uit: FOTO, lijst: true, query: { album_id: getal("album", "Only this album", { min: 1 }), q: tekst("q", "Search words", { max: 200 }), ...VERDER }, doe: (v) => verder(v, "/api/photos", {}, "taken_at") },
  { methode: "GET", pad: "/photos/{id}", groep: "Photos", recht: "photos:read", titel: "Get a photo", uit: FOTO, doe: (v) => v.binnen("GET", `/api/photos/${v.id}`) },
  { methode: "GET", pad: "/photos/{id}/thumbnail", groep: "Photos", recht: "photos:read", titel: "Download a small preview", bestand: (id) => `/api/photos/${id}/thumb` },
  { methode: "GET", pad: "/photos/{id}/content", groep: "Photos", recht: "photos:read", titel: "Download the original", bestand: (id) => `/api/photos/${id}/original?download=1` },
  { methode: "GET", pad: "/albums", groep: "Photos", recht: "photos:read", titel: "List albums", uit: { id: nr(), name: tekst("name", "Name"), count: getal("count", "Number of photos") }, lijst: true, async doe(v) { return { items: await v.binnen("GET", "/api/albums") }; } },

  { methode: "GET", pad: "/clients", groep: "Work", recht: "work:read", titel: "List clients", uitleg: "Work only answers when the person uses it. Amounts are in cents.", uit: KLANT, lijst: true, async doe(v) { return { items: (await v.binnen("GET", "/api/klanten")).items }; } },
  { methode: "GET", pad: "/clients/{id}", groep: "Work", recht: "work:read", titel: "Get a client", uit: KLANT, doe: (v) => v.binnen("GET", `/api/klanten/${v.id}`) },
  { methode: "POST", pad: "/clients", groep: "Work", recht: "work:write", titel: "Create a client", body: zonder(KLANT, "id"), verplicht: ["name"], uit: KLANT, doe: (v) => v.binnen("POST", "/api/klanten", v.body) },
  { methode: "PATCH", pad: "/clients/{id}", groep: "Work", recht: "work:write", titel: "Change a client", uitleg: "Clients with hours or invoices can't be deleted; set `status` to `archived`.", body: zonder(KLANT, "id"), uit: KLANT, doe: (v) => v.binnen("PATCH", `/api/klanten/${v.id}`, v.body) },
  { methode: "GET", pad: "/projects", groep: "Work", recht: "work:read", titel: "List open projects", uit: PROJECT, lijst: true, async doe(v) { return { items: (await v.binnen("GET", "/api/klanten")).projecten }; } },
  { methode: "GET", pad: "/time-entries", groep: "Work", recht: "work:read", titel: "List hours, newest first", uit: UREN, lijst: true, query: { from: dag("van", "From this day"), to: dag("tot", "Up to and including this day"), client_id: tekst("klant", "Only this client", { patroon: UUID }), ...BLAD },
    async doe(v) { const r = await v.binnen("GET", `/api/uren${vraag(v.query)}`); return { items: r.items, total: r.totaal }; } },
  { methode: "POST", pad: "/time-entries", groep: "Work", recht: "work:write", titel: "Write hours", uitleg: "The rate follows from the project, the client or the usual rate.", body: zonder(UREN, "id", "hourly_rate", "invoiced"), verplicht: ["date", "minutes"], uit: UREN, doe: (v) => v.binnen("POST", "/api/uren", v.body) },
  { methode: "PATCH", pad: "/time-entries/{id}", groep: "Work", recht: "work:write", titel: "Change hours", uitleg: "Hours on an invoice give 409.", body: zonder(UREN, "id", "hourly_rate", "invoiced"), uit: UREN, doe: (v) => v.binnen("PATCH", `/api/uren/${v.id}`, v.body) },
  { methode: "DELETE", pad: "/time-entries/{id}", groep: "Work", recht: "work:write", titel: "Delete hours", doe: (v) => v.binnen("DELETE", `/api/uren/${v.id}`) },
  { methode: "GET", pad: "/invoices", groep: "Work", recht: "work:read", titel: "List invoices", uit: FACTUUR, lijst: true, query: { show: tekst("wat", "Which ones (default all)", { keuze: { all: "alles", outstanding: "open", drafts: "concept" } }), client_id: tekst("klant", "Only this client", { patroon: UUID }), ...BLAD },
    async doe(v) { const r = await v.binnen("GET", `/api/facturen${vraag(v.query)}`); return { items: r.items, total: r.totaal }; } },
  { methode: "GET", pad: "/invoices/{id}", groep: "Work", recht: "work:read", titel: "Get an invoice", uit: FACTUUR, doe: (v) => v.binnen("GET", `/api/facturen/${v.id}`) },
  { methode: "GET", pad: "/invoices/{id}/content", groep: "Work", recht: "work:read", titel: "Download an invoice as pdf", bestand: (id) => `/api/facturen/${id}/pdf?download=1` },
  { methode: "POST", pad: "/invoices", groep: "Work", recht: "work:write", titel: "Prepare a draft invoice", uitleg: "Puts the open hours of a client on a draft. Only the person can check it, make it final and send it.", body: { client_id: tekst("klant", "Client", { patroon: UUID }), until: dag("tot", "Hours up to and including this day"), include_trips: ja("ritten", "Also the trips") }, verplicht: ["client_id"], uit: FACTUUR, doe: (v) => v.binnen("POST", "/api/facturen", v.body) },
  { methode: "GET", pad: "/supplier-invoices", groep: "Work", recht: "work:read", titel: "List invoices you received", uitleg: "To add one, upload it to the folder Administratie/Binnen; the cloud reads it and the person checks it.", uit: INKOOP, lijst: true, query: { show: tekst("wat", "Which ones (default new)", { keuze: { new: "nieuw", approved: "goed", skipped: "over" } }), ...BLAD },
    async doe(v) { return { items: (await v.binnen("GET", `/api/inkoop${vraag(v.query)}`)).items }; } },
  { methode: "GET", pad: "/supplier-invoices/{id}", groep: "Work", recht: "work:read", titel: "Get an invoice you received", uit: INKOOP, doe: (v) => v.binnen("GET", `/api/inkoop/${v.id}`) },

  // Waarom iemand er niet is (vrij of ziek) geven we hier nooit, ook niet aan wie het in de app wel ziet.
  { methode: "GET", pad: "/absences", groep: "Team", recht: "team:read", titel: "List who is away", uitleg: "Only answers when Team is on. Says that someone is away, never why.", uit: AFWEZIG, lijst: true, verplicht: ["from", "to"], query: { from: dag("van", "From this day"), to: dag("tot", "Up to and including this day") },
    async doe(v) { return { items: (await v.binnen("GET", `/api/team/afwezig${vraag(v.query)}`)).items.map((a: Obj) => ({ ...a, wieId: a.wie.id, wieNaam: a.wie.naam })) }; } },
  { methode: "GET", pad: "/announcements", groep: "Team", recht: "team:read", titel: "List announcements, newest first", uitleg: "The latest 30.", uit: MEDEDELING, lijst: true, async doe(v) { return { items: (await v.binnen("GET", "/api/team/mededelingen")).items }; } },

  { methode: "GET", pad: "/ticket-desks", groep: "Tickets", recht: "tickets:read", titel: "List desks", uitleg: "Tickets only answers when the cloud uses it.", uit: { id: nr(), name: tekst("naam", "Name"), description: tekst("uitleg", "What it is for"), member: ja("mijn", "Whether this person handles its tickets") }, lijst: true, async doe(v) { return { items: (await v.binnen("GET", "/api/tickets/stand")).loketten }; } },
  { methode: "GET", pad: "/tickets", groep: "Tickets", recht: "tickets:read", titel: "List tickets", uitleg: "Everything this person may see: what they reported or follow, and the tickets of their desks.", uit: TICKET, lijst: true,
    query: { state: tekst("stand", "Which ones (default open)", { keuze: { open: "open", solved: "klaar", all: "alles" } }), desk_id: getal("loket", "Only this desk", { min: 1 }), kind: tekst("soort", "Only this kind", { keuze: TICKETSOORT }), q: tekst("q", "Search words", { max: 200 }), ...BLAD },
    async doe(v) { const r = await v.binnen("GET", `/api/tickets${vraag(v.query)}`); return { items: r.items.map(ticket), total: r.totaal }; } },
  { methode: "GET", pad: "/tickets/{id}", groep: "Tickets", recht: "tickets:read", titel: "Get a ticket", uit: TICKETHEEL, async doe(v) { return ticket(await v.binnen("GET", `/api/tickets/${v.id}`)); } },
  { methode: "POST", pad: "/tickets", groep: "Tickets", recht: "tickets:write", titel: "Report something", uitleg: "For a monitoring program, a form on your intranet or a script. The priority follows from impact and urgency.", verplicht: ["title"], uit: TICKETHEEL,
    body: { title: TICKET.title, text: tekst("tekst", "What is going on", { max: 20_000 }), kind: TICKET.kind, desk_id: getal("loket", "Desk (default the first one)", { min: 1 }), impact: getal("gevolg", "1 everyone, 2 a few people, 3 one person", { min: 1, max: 3 }), urgency: getal("haast", "1 can't go on, 2 with difficulty, 3 can wait", { min: 1, max: 3 }) },
    async doe(v) { checkRateLimit(`platform-tickets:${v.userId}`, 60, 36e5); return ticket(await v.binnen("POST", "/api/tickets", { ...v.body, bron: "api" })); } },
  { methode: "PATCH", pad: "/tickets/{id}", groep: "Tickets", recht: "tickets:write", titel: "Change a ticket", uitleg: "Only for people who handle the ticket. Send a `solution` when you set the status to `solved`.", body: { title: TICKET.title, kind: TICKET.kind, status: TICKET.status, priority: TICKET.priority, desk_id: getal("loket", "Move to this desk", { min: 1 }), solution: tekst("oplossing", "How it was solved", { max: 20_000 }) }, uit: TICKETHEEL,
    async doe(v) { return ticket(await v.binnen("PATCH", `/api/tickets/${v.id}`, v.body)); } },
  { methode: "POST", pad: "/tickets/{id}/replies", groep: "Tickets", recht: "tickets:write", titel: "Reply to a ticket", body: { text: tekst("tekst", "Text", { max: 20_000, min: 1 }), internal: ja("intern", "Only for people who handle the ticket") }, verplicht: ["text"], uit: TICKETHEEL, async doe(v) { return ticket(await v.binnen("POST", `/api/tickets/${v.id}/regels`, v.body)); } },

  { methode: "GET", pad: "/messages", groep: "Mail", recht: "mail:read", titel: "List mail, newest first", uit: MAILREGEL, lijst: true, query: { folder: tekst("folder", "Folder (default inbox)", { keuze: MAPPEN }), q: tekst("q", "Search in all folders", { max: 500 }), ...VERDER },
    doe: (v) => verder(v, "/api/mail/messages", v.query.q ? { folder: undefined } : { folder: v.query.folder ?? "inbox" }, "date", mailRegel) },
  { methode: "GET", pad: "/messages/{id}", groep: "Mail", recht: "mail:read", titel: "Get a message", uitleg: "Reading a message this way does not mark it as read.", uit: MAIL,
    async doe(v) { const m = await v.binnen("GET", `/api/mail/messages/${v.id}`); return { ...mailRegel(m), cc: adressen(m.cc_addrs) }; } },
  { methode: "GET", pad: "/attachments/{id}", groep: "Mail", recht: "mail:read", titel: "Download an attachment", bestand: (id) => `/api/mail/attachments/${id}` },
  { methode: "POST", pad: "/drafts", groep: "Mail", recht: "mail:draft", titel: "Prepare a draft", uitleg: "The draft waits in the cloud; only the person can send it. There is no way to send mail with a key.", body: CONCEPT, uit: { id: tekst("id", "Identifier") },
    doe: (v) => v.binnen("PUT", `/api/mail/drafts/${crypto.randomUUID()}`, v.body) },

  { methode: "GET", pad: "/webhooks", groep: "Webhooks", recht: "webhooks:write", titel: "List the webhooks of this key", uit: WEBHOOK, lijst: true, async doe(v) { return { items: seintjesVan(v.userId, v.sleutel.id).map(toon) }; } },
  { methode: "POST", pad: "/webhooks", groep: "Webhooks", recht: "webhooks:write", titel: "Be told when something changes",
    uitleg: `We send a \`ping\` first; answer with a 2xx status. After that you get \`{ "type": "task.created", "timestamp": "…", "data": { "id": 12 } }\`, signed according to Standard Webhooks with the \`secret\` you get once. The message only says what changed; fetch it with your key. An answer outside 2xx is tried again for about three days, 410 stops at once. You may only listen to parts your key can read. Events: ${Object.keys(SOORTEN).map((s) => `\`${s}\``).join(", ")}.`,
    body: { url: tekst("adres", "https address to send to", { max: 2000, min: 1 }), events: { in: "soorten", type: "list", uitleg: "Which events", max: 50 } }, verplicht: ["url", "events"], uit: { ...WEBHOOK, secret: tekst("geheim", "Check signatures with this. Shown only now") },
    async doe(v) {
      checkRateLimit(`seintjes:${v.userId}`, 30);
      const soorten = v.body.soorten as string[], vreemd = soorten.find((s) => !Object.hasOwn(SOORTEN, s)), mist = soorten.find((s) => !vreemd && !magDit(v.sleutel.rechten, SOORTEN[s]));
      if (!soorten.length || vreemd) throw fout(400, `Unknown event: ${vreemd ?? ""}`);
      if (mist) throw fout(403, `Deze sleutel mist het recht ${SOORTEN[mist]}`);
      const { rij, geheim } = await maakSeintje(v.userId, { naam: v.sleutel.naam, adres: v.body.adres, soorten, sleutelId: v.sleutel.id });
      return { ...toon(rij), geheim };
    } },
  { methode: "DELETE", pad: "/webhooks/{id}", groep: "Webhooks", recht: "webhooks:write", titel: "Stop a webhook", async doe(v) { verwijder(een(v.userId, v.id, v.sleutel.id)); } },

  { methode: "POST", pad: "/notifications", groep: "Notifications", recht: "notify:send", titel: "Notify the person", uitleg: "Shows up in their notifications and, if they want, on their phone and computer. At most 30 an hour.", body: { title: tekst("titel", "Title", { max: 200, min: 1 }), text: tekst("tekst", "Text", { max: 500 }) }, verplicht: ["title"], uit: { shown: ja("ok", "False when the person turned these notifications off") },
    async doe(v) {
      checkRateLimit(`platform-meld:${v.userId}`, 30, 36e5);
      // De naam van de sleutel staat erbij, zodat een programma zich niet als de cloud zelf kan voordoen.
      return { ok: meld(v.userId, "cloud.programma", { vertaald: true, titel: `${v.sleutel.naam}: ${v.body.titel}`, tekst: v.body.tekst ?? "" }) };
    } },
];
